import React, { useEffect, useId, useRef, useState } from 'react';
import { formatTime } from '../../utils/format';
import { accentPalette } from '../../utils/accent';

const HEIGHT = 40;
const MID = HEIGHT / 2;
const AMPLITUDE = 4.5;
/** Must match the distance in the vt-wave-scroll keyframes. */
const WAVELENGTH = 24;

/** A sine wave from one wavelength left of 0, so the scrolling wave never shows a gap. */
function wavePath(width: number): string {
  const parts: string[] = [];
  for (let x = -WAVELENGTH; x <= width + WAVELENGTH; x += 2) {
    const y = MID + AMPLITUDE * Math.sin((2 * Math.PI * x) / WAVELENGTH);
    parts.push(`${parts.length ? 'L' : 'M'}${x} ${y.toFixed(2)}`);
  }
  return parts.join('');
}

/**
 * Seek bar drawn as a neon wave: the played part ripples in a cyan → violet → pink gradient that
 * spans 0 to the playhead, ending in a glowing dot; the rest is a dim flat line. Drag or click to
 * seek, arrow keys step 5 s (15 s with Shift).
 */
export const WaveProgress: React.FC<{
  current: number;
  duration: number;
  playing: boolean;
  disabled?: boolean;
  /** Cover colour; the wave is drawn in tints of it. */
  accent?: string;
  onSeek: (seconds: number) => void;
}> = ({ current, duration, playing, disabled = false, accent, onSeek }) => {
  const palette = accentPalette(accent);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [scrub, setScrub] = useState<number | null>(null);
  const id = useId().replace(/:/g, '');
  const canSeek = !disabled && duration > 0;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const shown = scrub ?? current;
  const fraction = duration > 0 ? Math.min(1, Math.max(0, shown / duration)) : 0;
  const x = fraction * width;

  const timeAt = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * duration;
  };

  return (
    <div>
      <div
        ref={box}
        role="slider"
        tabIndex={canSeek ? 0 : -1}
        aria-label="Vị trí phát"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(shown)}
        aria-valuetext={`${formatTime(shown)} / ${formatTime(duration)}`}
        aria-disabled={!canSeek}
        className={`relative rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-400/60 ${canSeek ? 'cursor-pointer' : 'opacity-50'}`}
        style={{ height: HEIGHT, touchAction: 'none' }}
        onPointerDown={(e) => {
          if (!canSeek) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setScrub(timeAt(e.clientX));
        }}
        onPointerMove={(e) => { if (scrub !== null) setScrub(timeAt(e.clientX)); }}
        onPointerUp={() => { if (scrub !== null) onSeek(scrub); setScrub(null); }}
        onPointerCancel={() => setScrub(null)}
        onKeyDown={(e) => {
          if (!canSeek) return;
          const step = e.shiftKey ? 15 : 5;
          let to: number | null = null;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') to = current + step;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') to = current - step;
          if (e.key === 'Home') to = 0;
          if (e.key === 'End') to = duration - 1;
          if (to === null) return;
          e.preventDefault();
          onSeek(Math.min(duration, Math.max(0, to)));
        }}
      >
        {width > 0 && (
          <svg width={width} height={HEIGHT} className="absolute inset-0 overflow-visible pointer-events-none" aria-hidden>
            <defs>
              <linearGradient id={`neon-${id}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={Math.max(x, 1)} y2="0">
                <stop offset="0%" stopColor={palette.shift} />
                <stop offset="55%" stopColor={palette.base} />
                <stop offset="100%" stopColor={palette.light} />
              </linearGradient>
              <clipPath id={`played-${id}`}>
                <rect x="-4" y="-20" width={x + 4} height={HEIGHT + 40} />
              </clipPath>
              <filter id={`glow-${id}`} x="-10%" y="-150%" width="120%" height="400%">
                <feGaussianBlur stdDeviation="2.6" result="blur" />
                <feMerge><feMergeNode in="blur" /><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
              <radialGradient id={`halo-${id}`}>
                <stop offset="0%" stopColor="#fff" stopOpacity="0.95" />
                <stop offset="30%" stopColor={palette.light} stopOpacity="0.8" />
                <stop offset="100%" stopColor={palette.light} stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* What is left: a dim, flat line */}
            <line x1={x} x2={width} y1={MID} y2={MID} stroke="white" strokeOpacity="0.16" strokeWidth="3" strokeLinecap="round" />

            {/* What has played: the rippling neon wave, calmer while paused */}
            <g clipPath={`url(#played-${id})`}>
              <g style={{ transformOrigin: `0 ${MID}px`, transform: `scaleY(${playing ? 1 : 0.35})`, transition: 'transform 500ms ease' }}>
                <path
                  d={wavePath(width)}
                  fill="none"
                  stroke={`url(#neon-${id})`}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  filter={`url(#glow-${id})`}
                  className="vt-wave-scroll"
                  style={{ animationPlayState: playing ? 'running' : 'paused' }}
                />
              </g>
            </g>

            {/* The playhead: a large glowing spark */}
            {duration > 0 && (
              <g transform={`translate(${x} ${MID})`}>
                <circle r="17" fill={`url(#halo-${id})`} className="vt-spark-pulse" style={{ animationPlayState: playing ? 'running' : 'paused' }} />
                <circle r={scrub !== null ? 8 : 6.5} fill="#fff" filter={`url(#glow-${id})`} />
                <circle r="3" fill="#fdf4ff" />
              </g>
            )}
          </svg>
        )}
      </div>
      <div className="flex justify-between text-[11px] font-mono text-zinc-400 mt-0.5">
        <span className={scrub !== null ? 'text-fuchsia-300' : ''}>{formatTime(shown)}</span>
        <span>{duration > 0 ? `-${formatTime(Math.max(0, duration - shown))}` : '--:--'}</span>
      </div>
    </div>
  );
};
