import React, { useState } from 'react';
import { X, Moon, Clock, Ban } from 'lucide-react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { formatTime } from '../../utils/format';

interface SleepTimerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SleepTimerModal: React.FC<SleepTimerModalProps> = ({ isOpen, onClose }) => {
  const sleepTimerRemaining = usePlayerStore((s) => s.sleepTimerRemaining);
  const startSleepTimer = usePlayerStore((s) => s.startSleepTimer);
  const cancelSleepTimer = usePlayerStore((s) => s.cancelSleepTimer);
  const sleepAtTrackEnd = usePlayerStore((s) => s.sleepAtTrackEnd);
  const sleepAtEndOfTrack = usePlayerStore((s) => s.sleepAtEndOfTrack);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const currentTitle = useQueueStore((s) => s.currentTrack?.title);

  const [customMinutes, setCustomMinutes] = useState('20');

  if (!isOpen) return null;

  const presets = [15, 30, 45, 60, 90];

  const handleSelectPreset = (min: number) => {
    startSleepTimer(min);
  };

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number.parseInt(customMinutes, 10);
    if (!Number.isNaN(val) && val > 0) {
      startSleepTimer(val);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Hẹn giờ phát nhạc" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none">
      <div className="w-full max-w-md bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl p-6 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/5">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400">
              <Moon size={18} />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">Hẹn giờ tắt nhạc (Sleep Timer)</h3>
              <p className="text-xs text-zinc-400">Tự động giảm âm lượng và dừng nhạc trước khi ngủ</p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Current Timer Status */}
        {sleepAtTrackEnd ? (
          <div className="my-6 p-5 rounded-2xl bg-gradient-to-br from-indigo-500/15 to-rose-500/10 border border-indigo-500/20 flex flex-col items-center justify-center text-center">
            <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-2">
              <Moon size={14} />
              <span>Dừng khi hết bài này</span>
            </div>
            <div className="text-base font-bold text-white my-1 max-w-full truncate">{currentTitle || 'Bài đang phát'}</div>
            <p className="text-[11px] text-zinc-400 mt-2">
              {duration > 0 ? `Còn khoảng ${formatTime(Math.max(0, duration - currentTime))}. ` : ''}Nhạc dừng đúng lúc bài kết thúc (tua hay tạm dừng vẫn tính đúng),
              bài kế tiếp được nạp sẵn để bấm Phát là nghe tiếp.
            </p>
            <button
              onClick={cancelSleepTimer}
              className="mt-4 flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-xs font-semibold transition-colors"
            >
              <Ban size={14} />
              <span>Hủy hẹn giờ</span>
            </button>
          </div>
        ) : sleepTimerRemaining !== null ? (
          <div className="my-6 p-5 rounded-2xl bg-gradient-to-br from-indigo-500/15 to-rose-500/10 border border-indigo-500/20 flex flex-col items-center justify-center text-center">
            <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-2">
              <Clock size={14} className="animate-pulse" />
              <span>Đang đếm ngược</span>
            </div>
            <div className="text-4xl font-extrabold font-mono text-white tracking-wider my-1">
              {formatTime(sleepTimerRemaining)}
            </div>
            <p className="text-[11px] text-zinc-400 mt-2">
              Nhạc sẽ tự động mờ dần âm lượng và dừng khi hết giờ.
            </p>
            <button
              onClick={cancelSleepTimer}
              className="mt-4 flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-xs font-semibold transition-colors"
            >
              <Ban size={14} />
              <span>Hủy hẹn giờ</span>
            </button>
          </div>
        ) : (
          <div className="my-6 space-y-4">
            <div className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
              Chọn thời gian tắt
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              {presets.map((min) => (
                <button
                  key={min}
                  onClick={() => handleSelectPreset(min)}
                  className="py-3 px-2 rounded-2xl bg-zinc-900/80 hover:bg-zinc-800 border border-white/5 hover:border-white/20 text-white font-semibold text-xs transition-all hover:scale-105 active:scale-95"
                >
                  {min} phút
                </button>
              ))}
              <button
                onClick={sleepAtEndOfTrack}
                className="py-3 px-2 rounded-2xl bg-gradient-to-tr from-indigo-500/20 to-rose-500/20 hover:from-indigo-500/30 hover:to-rose-500/30 border border-indigo-500/30 text-white font-semibold text-xs transition-all hover:scale-105 active:scale-95"
              >
                Hết bài hiện tại
              </button>
            </div>

            {/* Custom Input */}
            <form onSubmit={handleCustomSubmit} className="pt-2 flex gap-2">
              <input
                type="number"
                min={1}
                max={360}
                placeholder="Số phút khác"
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                className="flex-1 px-4 py-2.5 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors"
              >
                Hẹn giờ
              </button>
            </form>
          </div>
        )}

        <div className="flex justify-end pt-2">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
