import React, { useEffect, useRef, useState } from 'react';
import {
  Pin,
  PinOff,
  Lock,
  Unlock,
  Languages,
  X,
  Sparkles,
  Sliders,
  Move,
} from 'lucide-react';
import { useHoldToDrag } from '../../utils/useHoldToDrag';
import {
  LyricBarDisplay,
  LyricBarSettings,
  lyricPlateStyle,
  type LyricFontSize,
} from '../ui/LyricBarDisplay';

interface LyricSyncData {
  trackTitle: string;
  artist: string;
  currentLine: string;
  nextLine?: string;
  translation?: string;
  progress: number; // 0 to 100
  isPlaying: boolean;
}

interface DesktopLyricSettings {
  opacity: number;
  isPinned: boolean;
  isLocked: boolean;
  fontSize: LyricFontSize;
  showTranslation: boolean;
}

const SETTINGS_KEY = 'vt_desktop_lyric_settings';
const DEFAULT_SETTINGS: DesktopLyricSettings = {
  opacity: 0.85,
  isPinned: true,
  isLocked: false,
  fontSize: 'base',
  showTranslation: true,
};

const loadSettings = (): DesktopLyricSettings => {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
};

const FONT_SIZE_CLASS: Record<LyricFontSize, string> = {
  sm: 'text-base sm:text-lg',
  base: 'text-lg sm:text-xl',
  lg: 'text-xl sm:text-2xl',
  xl: 'text-2xl sm:text-3xl',
};

export const DesktopLyricWindow: React.FC = () => {
  const [data, setData] = useState<LyricSyncData>({
    trackTitle: '',
    artist: '',
    currentLine: '',
    nextLine: '',
    translation: '',
    progress: 0,
    isPlaying: false,
  });

  const [settings, setSettings] = useState<DesktopLyricSettings>(loadSettings);
  const { opacity, isPinned, isLocked, fontSize, showTranslation } = settings;
  const [hovered, setHovered] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  const update = (patch: Partial<DesktopLyricSettings>) => setSettings((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // storage unavailable: settings last for this window only
    }
  }, [settings]);

  // Pin state lives in the window manager; apply the saved choice on open.
  useEffect(() => {
    window.electronAPI?.setAlwaysOnTop?.(isPinned);
  }, [isPinned]);

  useEffect(() => {
    // Older versions faded the whole window; make sure only the plate is see-through now.
    window.electronAPI?.setWindowOpacity?.(1);
    if (window.electronAPI?.onDesktopLyricSync) {
      return window.electronAPI.onDesktopLyricSync((synced: LyricSyncData) => setData(synced));
    }
  }, []);

  // Throttle window moves to one per frame.
  const pendingMove = useRef<{ dx: number; dy: number } | null>(null);
  const moveFrame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(moveFrame.current), []);

  const drag = useHoldToDrag({
    disabled: isLocked,
    onDragStart: () => window.electronAPI?.desktopLyricDrag?.('start', 0, 0),
    onDragMove: (dx, dy) => {
      pendingMove.current = { dx, dy };
      if (moveFrame.current) return;
      moveFrame.current = requestAnimationFrame(() => {
        moveFrame.current = 0;
        const move = pendingMove.current;
        if (move) window.electronAPI?.desktopLyricDrag?.('move', move.dx, move.dy);
      });
    },
    onDragEnd: () => {
      cancelAnimationFrame(moveFrame.current);
      moveFrame.current = 0;
      const move = pendingMove.current;
      if (move) window.electronAPI?.desktopLyricDrag?.('move', move.dx, move.dy);
      pendingMove.current = null;
      window.electronAPI?.desktopLyricDrag?.('end', 0, 0);
    },
  });
  const isDragging = drag.state === 'dragging';
  const controlsVisible = hovered || showSettings;

  const sendCommand = (command: 'prev' | 'next') => window.electronAPI?.desktopLyricCommand?.(command);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setShowSettings(false);
      }}
      className="w-screen h-screen p-2 select-none overflow-hidden"
    >
      {/* Glass plate: only its background follows the opacity setting */}
      <div
        {...drag.handlers}
        className={`w-full h-full rounded-2xl border flex flex-col overflow-hidden transition-[border-color,background-color] duration-200 touch-none ${
          isDragging ? 'cursor-grabbing' : isLocked ? 'cursor-default' : 'cursor-grab'
        }`}
        style={lyricPlateStyle(opacity, controlsVisible, isDragging)}
        title={isLocked ? undefined : 'Bấm giữ & kéo để di chuyển'}
      >
        <div
          className={`flex items-center justify-between px-3 py-1.5 bg-black/55 border-b border-white/5 text-xs text-zinc-300 transition-opacity ${
            controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex items-center gap-1 font-bold text-[10px] tracking-wider uppercase text-rose-400 shrink-0">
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
              title="Chỉnh độ trong suốt nền & cỡ chữ"
            >
              <Sliders size={13} />
            </button>

            <button
              onClick={() => update({ showTranslation: !showTranslation })}
              className={`p-1 rounded-lg transition-colors ${
                showTranslation ? 'text-rose-400 bg-rose-500/15' : 'hover:bg-white/10 hover:text-white'
              }`}
              title={showTranslation ? 'Bật lời dịch song ngữ' : 'Tắt lời dịch'}
            >
              <Languages size={13} />
            </button>

            <button
              onClick={() => update({ isPinned: !isPinned })}
              className={`p-1 rounded-lg transition-colors ${
                isPinned ? 'text-rose-400 bg-rose-500/15' : 'hover:bg-white/10 hover:text-white'
              }`}
              title={isPinned ? 'Đang ghim trên cùng' : 'Ghim trên cùng'}
            >
              {isPinned ? <Pin size={13} className="fill-current" /> : <PinOff size={13} />}
            </button>

            <button
              onClick={() => update({ isLocked: !isLocked })}
              className={`p-1 rounded-lg transition-colors ${
                isLocked ? 'text-amber-400 bg-amber-500/15' : 'hover:bg-white/10 hover:text-white'
              }`}
              title={isLocked ? 'Vị trí đã khóa' : 'Khóa vị trí'}
            >
              {isLocked ? <Lock size={13} /> : <Unlock size={13} />}
            </button>

            <button
              onClick={() => window.electronAPI?.closeWindow?.()}
              className="p-1 rounded-lg hover:bg-white/10 hover:text-rose-400 transition-colors ml-1"
              title="Đóng cửa sổ lời bài hát"
            >
              <X size={13} />
            </button>
          </div>
        </div>

        {showSettings && (
          <LyricBarSettings
            opacity={opacity}
            onOpacity={(value) => update({ opacity: Math.max(0, Math.min(1, value)) })}
            fontSize={fontSize}
            onFontSize={(value) => update({ fontSize: value })}
          />
        )}

        <div className="flex-1 flex flex-col justify-center">
          <LyricBarDisplay
            title={data.trackTitle}
            artist={data.artist}
            currentLine={data.currentLine}
            nextLine={data.nextLine}
            translation={data.translation}
            progress={data.progress}
            showTranslation={showTranslation}
            fontSizeClass={FONT_SIZE_CLASS[fontSize]}
            idleText="VT Music Player • Lời bài hát để bàn"
            active={controlsVisible}
            onPrev={() => sendCommand('prev')}
            onNext={() => sendCommand('next')}
          />
        </div>
      </div>
    </div>
  );
};
