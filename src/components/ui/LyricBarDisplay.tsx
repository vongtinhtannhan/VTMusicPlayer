import React from 'react';
import { Music, SkipBack, SkipForward, Type } from 'lucide-react';

export type LyricFontSize = 'sm' | 'base' | 'lg' | 'xl';

interface LyricBarDisplayProps {
  title: string;
  artist: string;
  currentLine: string;
  nextLine?: string;
  translation?: string;
  /** Karaoke sweep for the current line, 0–100. */
  progress: number;
  showTranslation: boolean;
  fontSizeClass: string;
  idleText: string;
  /** True while the bar is hovered: the skip buttons become fully visible. */
  active: boolean;
  onPrev?: () => void;
  onNext?: () => void;
}

// Text stays readable when the background is fully transparent.
const SHADOW = '[text-shadow:0_1px_3px_rgba(0,0,0,0.9),0_0_10px_rgba(0,0,0,0.55)]';
const GLYPH_SHADOW = 'drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]';

const SkipButton: React.FC<{ direction: 'prev' | 'next'; active: boolean; onClick?: () => void }> = ({ direction, active, onClick }) => (
  <button
    onClick={onClick}
    disabled={!onClick}
    className={`shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-white transition-all hover:bg-white/15 hover:scale-110 active:scale-95 disabled:opacity-0 ${GLYPH_SHADOW} ${
      active ? 'opacity-100' : 'opacity-45'
    }`}
    title={direction === 'prev' ? 'Bài trước' : 'Bài tiếp theo'}
    aria-label={direction === 'prev' ? 'Bài trước' : 'Bài tiếp theo'}
  >
    {direction === 'prev' ? <SkipBack size={17} className="fill-current" /> : <SkipForward size={17} className="fill-current" />}
  </button>
);

export const LyricBarDisplay: React.FC<LyricBarDisplayProps> = ({
  title,
  artist,
  currentLine,
  nextLine,
  translation,
  progress,
  showTranslation,
  fontSizeClass,
  idleText,
  active,
  onPrev,
  onNext,
}) => (
  <div className="flex items-center gap-1.5 px-2 sm:px-3 py-3 sm:py-4">
    <SkipButton direction="prev" active={active} onClick={title ? onPrev : undefined} />

    <div className="flex-1 min-w-0 flex flex-col items-center justify-center text-center space-y-1">
      {currentLine ? (
        <>
          {/* Active line, karaoke sweep */}
          <div className={`font-extrabold tracking-tight relative leading-snug max-w-full ${fontSizeClass}`}>
            <span className={`text-zinc-200/80 ${SHADOW}`}>{currentLine}</span>
            <span
              className="absolute inset-0 text-transparent bg-clip-text bg-gradient-to-r from-amber-300 via-rose-400 to-pink-400 whitespace-normal select-none pointer-events-none drop-shadow-[0_0_10px_rgba(251,191,36,0.55)]"
              style={{
                clipPath: `polygon(0 0, ${progress}% 0, ${progress}% 100%, 0 100%)`,
                transition: 'clip-path 0.15s linear',
              }}
            >
              {currentLine}
            </span>
          </div>

          {showTranslation && translation && (
            <p className={`text-xs sm:text-sm font-medium italic text-emerald-300 ${SHADOW}`}>{translation}</p>
          )}

          {nextLine && (
            <p className={`text-[11px] sm:text-xs text-zinc-300/70 font-medium truncate max-w-full ${SHADOW}`}>{nextLine}</p>
          )}
        </>
      ) : title ? (
        <>
          {/* No lyric (or intro): show what is playing */}
          <div
            className={`font-extrabold tracking-tight leading-snug truncate max-w-full text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-rose-300 to-pink-300 ${GLYPH_SHADOW} ${fontSizeClass}`}
          >
            {title}
          </div>
          <p className={`text-xs sm:text-sm font-semibold text-zinc-200 truncate max-w-full ${SHADOW}`}>{artist}</p>
          {nextLine && (
            <p className={`text-[11px] text-zinc-300/60 font-medium truncate max-w-full ${SHADOW}`}>♪ {nextLine}</p>
          )}
        </>
      ) : (
        <div className={`flex items-center gap-2 text-zinc-300 py-1 ${SHADOW}`}>
          <Music size={15} className="text-rose-400 animate-pulse" />
          <span className="text-xs sm:text-sm font-medium">{idleText}</span>
        </div>
      )}
    </div>

    <SkipButton direction="next" active={active} onClick={title ? onNext : undefined} />
  </div>
);

/** Background strength (0 = only the text floats) and font size. */
export const LyricBarSettings: React.FC<{
  opacity: number;
  onOpacity: (value: number) => void;
  fontSize: LyricFontSize;
  onFontSize: (value: LyricFontSize) => void;
}> = ({ opacity, onOpacity, fontSize, onFontSize }) => (
  <div data-no-drag className="p-3 bg-zinc-900/95 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs">
    <label className="flex items-center gap-2">
      <span className="text-zinc-400 font-medium">Độ đậm nền:</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={opacity}
        onChange={(e) => onOpacity(Number.parseFloat(e.target.value))}
        className="w-28 accent-rose-500 cursor-pointer"
      />
      <span className="font-mono text-zinc-300 font-bold w-10 text-right">{Math.round(opacity * 100)}%</span>
      <span className="text-[10px] text-zinc-500 hidden sm:inline">(chữ luôn giữ nguyên)</span>
    </label>

    <div className="flex items-center gap-1.5">
      <Type size={13} className="text-zinc-400" />
      {(['sm', 'base', 'lg', 'xl'] as const).map((size) => (
        <button
          key={size}
          onClick={() => onFontSize(size)}
          className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase transition-colors ${
            fontSize === size ? 'bg-rose-500 text-white' : 'bg-zinc-800 text-zinc-400 hover:text-white'
          }`}
        >
          {size}
        </button>
      ))}
    </div>
  </div>
);

/** Background colour, blur and outline follow the opacity setting; text never fades. */
export function lyricPlateStyle(opacity: number, hovered: boolean, dragging: boolean): React.CSSProperties {
  // Keep a faint outline on hover so a fully transparent bar can still be found.
  const outline = Math.max(0.12 * Math.min(1, opacity * 3), hovered ? 0.18 : 0);
  return {
    backgroundColor: `rgba(9, 9, 11, ${opacity})`,
    backdropFilter: opacity > 0.02 ? `blur(${Math.round(16 * Math.min(1, opacity * 2))}px)` : 'none',
    borderColor: dragging ? 'rgba(244, 63, 94, 0.6)' : `rgba(255, 255, 255, ${outline})`,
    boxShadow: opacity > 0.02 ? `0 20px 40px rgba(0, 0, 0, ${0.5 * opacity})` : 'none',
  };
}
