import React, { useRef, useState } from 'react';
import {
  Pin,
  PinOff,
  Lock,
  Unlock,
  Languages,
  X,
  Sparkles,
  ExternalLink,
  Sliders,
  Move,
} from 'lucide-react';
import { useLyricsStore } from '../../stores/useLyricsStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { useFloatingLyricStore } from '../../stores/useFloatingLyricStore';
import { useHoldToDrag } from '../../utils/useHoldToDrag';
import { LyricBarDisplay, LyricBarSettings, lyricPlateStyle } from '../ui/LyricBarDisplay';
import { lineProgress } from '../../services/lyrics/parsers';

const FONT_SIZE_CLASS = {
  sm: 'text-sm sm:text-base',
  base: 'text-base sm:text-lg',
  lg: 'text-lg sm:text-xl',
  xl: 'text-xl sm:text-2xl',
} as const;

export const FloatingLyricBar: React.FC = () => {
  const isOpen = useFloatingLyricStore((s) => s.isOpen);
  if (!isOpen) return null;
  return <FloatingLyricBarOpen />;
};

const FloatingLyricBarOpen: React.FC = () => {
  const toggleOpen = useFloatingLyricStore((s) => s.toggleOpen);
  const opacity = useFloatingLyricStore((s) => s.opacity);
  const setOpacity = useFloatingLyricStore((s) => s.setOpacity);
  const isPinned = useFloatingLyricStore((s) => s.isPinned);
  const togglePinned = useFloatingLyricStore((s) => s.togglePinned);
  const isLocked = useFloatingLyricStore((s) => s.isLocked);
  const toggleLocked = useFloatingLyricStore((s) => s.toggleLocked);
  const fontSize = useFloatingLyricStore((s) => s.fontSize);
  const setFontSize = useFloatingLyricStore((s) => s.setFontSize);
  const showTranslation = useFloatingLyricStore((s) => s.showTranslation);
  const toggleTranslation = useFloatingLyricStore((s) => s.toggleTranslation);
  const position = useFloatingLyricStore((s) => s.position);
  const setPosition = useFloatingLyricStore((s) => s.setPosition);
  const toggleExternalWindow = useFloatingLyricStore((s) => s.toggleExternalWindow);

  const lyricsData = useLyricsStore((s) => s.lyricsData);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);
  const lyricOffset = useLyricsStore((s) => s.lyricOffset);
  const isTranslationEnabled = useLyricsStore((s) => s.isTranslationEnabled);
  const currentTrack = useQueueStore((s) => s.currentTrack);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrevious = usePlayerStore((s) => s.playPrevious);

  const [hovered, setHovered] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const dragOrigin = useRef({ x: 0, y: 0 });
  const lastDragPos = useRef<{ x: number; y: number } | null>(null);

  // Default position: bottom-center above the player bar
  const savedPos = position || {
    x: Math.max(20, (window.innerWidth - 680) / 2),
    y: Math.max(40, window.innerHeight - 230),
  };
  const currentPos = dragPos || savedPos;

  const clampPos = (x: number, y: number) => {
    const width = barRef.current?.offsetWidth ?? 200;
    const height = barRef.current?.offsetHeight ?? 90;
    return {
      x: Math.max(0, Math.min(window.innerWidth - Math.min(width, 200), x)),
      y: Math.max(0, Math.min(window.innerHeight - Math.min(height, 60), y)),
    };
  };

  const drag = useHoldToDrag({
    disabled: isLocked,
    onDragStart: () => {
      dragOrigin.current = { ...currentPos };
    },
    onDragMove: (dx, dy) => {
      const next = clampPos(dragOrigin.current.x + dx, dragOrigin.current.y + dy);
      lastDragPos.current = next;
      setDragPos(next);
    },
    onDragEnd: () => {
      // Persist once when the bar is dropped, not on every pointer move.
      if (lastDragPos.current) setPosition(lastDragPos.current);
      lastDragPos.current = null;
      setDragPos(null);
    },
  });
  const isDragging = drag.state === 'dragging';

  const lines = lyricsData?.parsedLines || [];
  const currentLine = activeLineIndex >= 0 && activeLineIndex < lines.length ? lines[activeLineIndex] : null;
  const nextLine = activeLineIndex + 1 < lines.length ? lines[activeLineIndex + 1] : null;

  const progressPercent = currentLine ? lineProgress(currentLine, currentTime + lyricOffset) : 0;

  const controlsVisible = hovered || showSettings;

  return (
    <div
      ref={barRef}
      {...drag.handlers}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setShowSettings(false);
      }}
      className={`fixed z-[100] w-[92vw] max-w-[700px] select-none rounded-2xl border overflow-hidden transition-[transform,border-color,background-color] duration-200 touch-none ${
        isDragging ? 'cursor-grabbing scale-[1.02]' : isLocked ? 'cursor-default' : 'cursor-grab'
      }`}
      style={{
        left: `${currentPos.x}px`,
        top: `${currentPos.y}px`,
        ...lyricPlateStyle(opacity, controlsVisible, isDragging),
      }}
      title={isLocked ? undefined : 'Bấm giữ & kéo để di chuyển'}
    >
      {/* Toolbar: has its own backing so it stays usable over a transparent plate */}
      <div
        className={`flex items-center justify-between px-3 py-1.5 bg-black/55 border-b border-white/5 text-xs text-zinc-300 transition-opacity ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex items-center gap-1.5 font-bold text-[10px] uppercase tracking-wider text-rose-400 shrink-0">
            <Sparkles size={12} />
            VT LYRIC BAR
          </span>
          <span className="flex items-center gap-1 text-[10px] text-zinc-500 truncate">
            {isLocked ? (
              <>
                <Lock size={10} /> Đã khóa vị trí
              </>
            ) : (
              <>
                <Move size={10} /> {isDragging ? 'Đang di chuyển…' : 'Bấm giữ & kéo để di chuyển'}
              </>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowSettings(!showSettings)}
            className={`p-1 rounded-lg transition-colors ${
              showSettings ? 'text-rose-400 bg-rose-500/15' : 'hover:bg-white/10 hover:text-white'
            }`}
            title="Tùy chỉnh độ trong suốt nền & cỡ chữ"
          >
            <Sliders size={13} />
          </button>

          <button
            onClick={toggleTranslation}
            className={`p-1 rounded-lg transition-colors ${
              showTranslation ? 'text-rose-400 bg-rose-500/15' : 'hover:bg-white/10 hover:text-white'
            }`}
            title={showTranslation ? 'Đang bật dịch song ngữ' : 'Tắt dịch'}
          >
            <Languages size={13} />
          </button>

          <button
            onClick={togglePinned}
            className={`p-1 rounded-lg transition-colors ${
              isPinned ? 'text-rose-400 bg-rose-500/15' : 'hover:bg-white/10 hover:text-white'
            }`}
            title={isPinned ? 'Đang ghim trên cùng' : 'Ghim trên cùng'}
          >
            {isPinned ? <Pin size={13} className="fill-current" /> : <PinOff size={13} />}
          </button>

          <button
            onClick={toggleLocked}
            className={`p-1 rounded-lg transition-colors ${
              isLocked ? 'text-amber-400 bg-amber-500/15' : 'hover:bg-white/10 hover:text-white'
            }`}
            title={isLocked ? 'Vị trí đã khóa' : 'Khóa vị trí'}
          >
            {isLocked ? <Lock size={13} /> : <Unlock size={13} />}
          </button>

          {window.electronAPI?.toggleDesktopLyricWindow && (
            <button
              onClick={toggleExternalWindow}
              className="p-1 rounded-lg hover:bg-white/10 hover:text-white transition-colors"
              title="Mở ra Cửa sổ Lời bài hát để bàn (Desktop Lyric)"
            >
              <ExternalLink size={13} />
            </button>
          )}

          <button
            onClick={() => toggleOpen(false)}
            className="p-1 rounded-lg hover:bg-white/10 hover:text-rose-400 transition-colors ml-1"
            title="Đóng khung lời nổi"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {showSettings && (
        <LyricBarSettings
          opacity={opacity}
          onOpacity={setOpacity}
          fontSize={fontSize}
          onFontSize={setFontSize}
        />
      )}

      <LyricBarDisplay
        title={currentTrack?.title || ''}
        artist={currentTrack?.artist || ''}
        currentLine={currentLine?.text || ''}
        nextLine={nextLine?.text}
        translation={isTranslationEnabled ? currentLine?.translation : undefined}
        progress={progressPercent}
        showTranslation={showTranslation}
        fontSizeClass={FONT_SIZE_CLASS[fontSize]}
        idleText="VT Music Player • Hãy phát nhạc để xem lời"
        active={controlsVisible}
        onPrev={() => void playPrevious()}
        onNext={() => void playNext()}
      />
    </div>
  );
};
