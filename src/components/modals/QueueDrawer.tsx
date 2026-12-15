import React from 'react';
import { X, Trash2, Music } from 'lucide-react';
import { useQueueStore } from '../../stores/useQueueStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { usePodcastStore } from '../../stores/usePodcastStore';
import { formatTime } from '../../utils/format';
import { TrackCover } from '../ui/TrackCover';
import { WindowedRows } from '../ui/WindowedRows';

interface QueueDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

export const QueueDrawer: React.FC<QueueDrawerProps> = ({ isOpen, onClose }) => {
  const queue = useQueueStore((s) => s.queue);
  const currentIndex = useQueueStore((s) => s.currentIndex);
  const removeFromQueue = useQueueStore((s) => s.removeFromQueue);
  const clearQueue = useQueueStore((s) => s.clearQueue);
  const setCurrentIndex = useQueueStore((s) => s.setCurrentIndex);

  const playTrack = usePlayerStore((s) => s.playTrack);
  const stopAndClear = usePlayerStore((s) => s.stopAndClear);

  const saveEpisodePosition = usePodcastStore((s) => s.saveEpisodePosition);

  const handleRemoveFromQueue = async (entryId: string | undefined) => {
    if (!entryId) return;
    const activeTrack = useQueueStore.getState().currentTrack;
    if (activeTrack?.queueEntryId === entryId && activeTrack.source === 'podcast') {
      await saveEpisodePosition(activeTrack.id, usePlayerStore.getState().currentTime);
    }
    const index = useQueueStore.getState().queue.findIndex((track) => track.queueEntryId === entryId);
    if (index === -1) return;
    const wasPlaying = usePlayerStore.getState().isPlaying;
    const transition = removeFromQueue(index);
    if (!transition.wasCurrent) return;
    if (transition.currentTrack) {
      await playTrack(transition.currentTrack, wasPlaying);
    } else {
      stopAndClear();
    }
  };

  const handleClearQueue = async () => {
    const activeTrack = useQueueStore.getState().currentTrack;
    if (activeTrack?.source === 'podcast') {
      await saveEpisodePosition(activeTrack.id, usePlayerStore.getState().currentTime);
    }
    clearQueue();
    stopAndClear();
  };

  if (!isOpen) return null;

  const handlePlayFromQueue = async (index: number) => {
    setCurrentIndex(index);
    const track = queue[index];
    if (track) {
      await playTrack(track);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Danh sách chờ phát" tabIndex={-1} className="fixed inset-y-0 right-0 z-40 w-80 sm:w-96 bg-zinc-950/95 border-l border-white/10 shadow-2xl backdrop-blur-2xl flex flex-col animate-in slide-in-from-right duration-200 select-none">
      {/* Header */}
      <div className="p-5 border-b border-white/5 flex items-center justify-between">
        <div>
          <h3 className="font-bold text-sm text-white">Danh sách chờ phát</h3>
          <p className="text-xs text-zinc-400">{queue.length} bài hát</p>
        </div>
        <div className="flex items-center gap-1">
          {queue.length > 0 && (
            <button
              onClick={handleClearQueue}
              className="p-2 rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-white/5 transition-colors"
              title="Xóa danh sách chờ"
            >
              <Trash2 size={16} />
            </button>
          )}
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      {/* Queue items */}
      <div className="flex-1 overflow-y-auto p-4">
        {queue.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-zinc-500 text-xs">
            Danh sách chờ đang trống
          </div>
        ) : (
          <WindowedRows count={queue.length} height={60} getRowKey={(i) => queue[i].queueEntryId ?? i} renderRow={(i) => {
            const track = queue[i];
            const isPlayingThis = i === currentIndex;
            return (
              <div
                className={`flex h-14 items-center justify-between rounded-xl border px-2.5 text-xs transition-colors group ${
                  isPlayingThis
                    ? 'bg-rose-500/15 border-rose-500/20 text-white font-medium'
                    : 'border-transparent hover:bg-white/5 text-zinc-300'
                }`}
              >
                <div
                  className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
                  onClick={() => handlePlayFromQueue(i)}
                >
                  <div className="w-9 h-9 rounded-lg overflow-hidden bg-zinc-900 shrink-0">
                    <TrackCover
                      track={track}
                      size={96}
                      alt={track.album}
                      className="w-full h-full object-cover"
                      fallback={
                        <div className="w-full h-full flex items-center justify-center text-zinc-600">
                          <Music size={14} />
                        </div>
                      }
                    />
                  </div>
                  <div className="min-w-0">
                    <p className={`truncate font-semibold ${isPlayingThis ? 'text-rose-400' : 'text-white'}`}>
                      {track.title}
                    </p>
                    <p className="text-[11px] text-zinc-400 truncate">{track.artist}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-mono text-zinc-500 text-[11px]">{formatTime(track.duration)}</span>
                  <button
                    onClick={() => handleRemoveFromQueue(track.queueEntryId)}
                    className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-rose-400 transition-opacity"
                    title="Xóa khỏi hàng đợi"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            );
          }} />
        )}
      </div>
    </div>
  );
};
