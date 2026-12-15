import React, { useState, useMemo, useEffect } from 'react';
import { X, Copy, Trash2, Check, ShieldCheck, AlertCircle, Sparkles } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import type { Track } from '../../types';
import { formatFileSize, formatSampleRate, getAudioQualityInfo } from '../../utils/format';

interface DuplicateCleanerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface DuplicateGroup {
  key: string;
  title: string;
  artist: string;
  bestTrackId: string;
  tracks: Track[];
}

function groupDuplicates(tracks: Track[]): DuplicateGroup[] {
  const map = new Map<string, Track[]>();

  for (const t of tracks) {
    const normTitle = t.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').trim();
    const normArtist = t.artist.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').trim();
    const key = `${normTitle}____${normArtist}`;

    const list = map.get(key) || [];
    list.push(t);
    map.set(key, list);
  }

  const groups: DuplicateGroup[] = [];

  for (const [key, items] of map.entries()) {
    if (items.length > 1) {
      // Find best track by priority: isHiRes > isLossless > highest sampleRate > highest bitrate > size
      const sorted = [...items].sort((a, b) => {
        const scoreA = (a.isHiRes ? 100 : 0) + (a.isLossless ? 50 : 0) + (a.sampleRate || 0) / 1000 + (a.bitrate || 0) / 10000;
        const scoreB = (b.isHiRes ? 100 : 0) + (b.isLossless ? 50 : 0) + (b.sampleRate || 0) / 1000 + (b.bitrate || 0) / 10000;
        return scoreB - scoreA;
      });

      groups.push({
        key,
        title: items[0].title,
        artist: items[0].artist,
        bestTrackId: sorted[0].id,
        tracks: sorted,
      });
    }
  }

  return groups;
}

export const DuplicateCleanerModal: React.FC<DuplicateCleanerModalProps> = ({ isOpen, onClose }) => {
  const tracks = useLibraryStore((s) => s.tracks);
  const removeTracks = useLibraryStore((s) => s.removeTracks);
  const saveError = useLibraryStore((s) => s.saveError);

  const duplicateGroups = useMemo(() => groupDuplicates(tracks), [tracks]);
  const duplicateIds = useMemo(() => new Set(duplicateGroups.flatMap(({ tracks }) => tracks.map(({ id }) => id))), [duplicateGroups]);

  // Track IDs marked for removal
  const [selectedIds, setSelectedToDelete] = useState<Set<string>>(() => {
    const set = new Set<string>();
    for (const g of duplicateGroups) {
      for (const t of g.tracks) {
        if (t.id !== g.bestTrackId) {
          set.add(t.id);
        }
      }
    }
    return set;
  });

  const selectedToDelete = useMemo(() => new Set([...selectedIds].filter((id) => duplicateIds.has(id))), [selectedIds, duplicateIds]);
  useEffect(() => {
    setSelectedToDelete((current) => {
      const valid = [...current].filter((id) => duplicateIds.has(id));
      return valid.length === current.size ? current : new Set(valid);
    });
  }, [duplicateIds]);

  const [isDeleting, setIsDeleting] = useState(false);
  const [successCount, setSuccessCount] = useState<number | null>(null);

  if (!isOpen) return null;

  const toggleSelectTrack = (trackId: string) => {
    const next = new Set(selectedToDelete);
    if (next.has(trackId)) {
      next.delete(trackId);
    } else {
      next.add(trackId);
    }
    setSelectedToDelete(next);
  };

  const calculateRecoverableSize = () => {
    let size = 0;
    for (const g of duplicateGroups) {
      for (const t of g.tracks) {
        if (selectedToDelete.has(t.id) && t.size) {
          size += t.size;
        }
      }
    }
    return size;
  };

  const handleBatchDelete = async () => {
    const latestTracks = useLibraryStore.getState().tracks;
    const latestIds = latestTracks === tracks ? duplicateIds :
      new Set(groupDuplicates(latestTracks).flatMap(({ tracks }) => tracks.map(({ id }) => id)));
    const ids = [...selectedToDelete].filter((id) => latestIds.has(id));
    if (ids.length === 0 || isDeleting) return;
    setIsDeleting(true);

    try {
      await removeTracks(ids);
    } catch {
      return;
    } finally {
      setIsDeleting(false);
    }

    setSuccessCount(ids.length);
    setTimeout(() => {
      setSuccessCount(null);
      onClose();
    }, 1800);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Dọn dẹp bài hát trùng lặp" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in select-none">
      <div className="w-full max-w-2xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-white/5">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-rose-500/20 text-rose-400">
              <Copy size={20} />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">Dọn dẹp bài hát trùng lặp</h3>
              <p className="text-xs text-zinc-400">
                Tìm các bài hát bị trùng tên và ca sĩ, ưu tiên giữ lại bản âm thanh chất lượng cao nhất
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {duplicateGroups.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center text-center text-zinc-500">
              <ShieldCheck size={48} className="text-emerald-400 mb-3" />
              <p className="text-base font-semibold text-white">Thư viện của bạn rất ngăn nắp!</p>
              <p className="text-xs text-zinc-400 mt-1">Không tìm thấy bài hát nào bị trùng lặp.</p>
            </div>
          ) : (
            <>
              {/* Summary Banner */}
              <div className="p-4 rounded-2xl bg-gradient-to-r from-rose-500/10 via-indigo-500/10 to-transparent border border-rose-500/20 flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-white">
                    Phát hiện {duplicateGroups.length} nhóm bài hát trùng lặp
                  </span>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Đã tự động chọn {selectedToDelete.size} bài chất lượng thấp hơn để loại bỏ
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-xs font-mono font-bold text-emerald-400">
                    +{formatFileSize(calculateRecoverableSize())}
                  </span>
                  <p className="text-[10px] text-zinc-500 uppercase tracking-wider">Dung lượng giải phóng</p>
                </div>
              </div>

              {/* Duplicate Clusters List */}
              <div className="space-y-4">
                {duplicateGroups.map((group) => (
                  <div
                    key={group.key}
                    className="p-4 rounded-2xl bg-zinc-900/50 border border-white/5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <div className="truncate">
                        <span className="text-sm font-bold text-white truncate block">{group.title}</span>
                        <span className="text-xs text-zinc-400">{group.artist}</span>
                      </div>
                      <span className="text-[10px] font-mono font-bold text-zinc-500 bg-white/5 px-2 py-0.5 rounded-full shrink-0">
                        {group.tracks.length} bản sao
                      </span>
                    </div>

                    <div className="space-y-1.5 pt-1">
                      {group.tracks.map((track) => {
                        const isBest = track.id === group.bestTrackId;
                        const isMarked = selectedToDelete.has(track.id);
                        const quality = getAudioQualityInfo(track);

                        return (
                          <div
                            key={track.id}
                            onClick={() => !isBest && toggleSelectTrack(track.id)}
                            className={`flex items-center justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
                              isBest
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-white'
                                : isMarked
                                ? 'bg-rose-500/10 border-rose-500/30 text-zinc-300'
                                : 'bg-zinc-800/40 border-white/5 text-zinc-400 hover:text-white'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 truncate">
                              <input
                                type="checkbox"
                                checked={isMarked}
                                disabled={isBest}
                                onChange={() => toggleSelectTrack(track.id)}
                                className="accent-rose-500 rounded cursor-pointer shrink-0"
                              />

                              <div className="truncate">
                                <span className="font-semibold">{track.album || 'Album chưa rõ'}</span>
                                <span className="text-[11px] text-zinc-400 font-mono ml-2">
                                  {track.format || 'AUDIO'}
                                  {track.sampleRate ? ` • ${formatSampleRate(track.sampleRate)}` : ''}
                                  {track.size ? ` • ${formatFileSize(track.size)}` : ''}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`text-[9px] font-extrabold uppercase px-1.5 py-0.2 rounded-full border ${quality.colorClass}`}
                              >
                                {quality.badge}
                              </span>
                              {isBest && (
                                <span className="text-[10px] font-bold text-emerald-400 bg-emerald-500/20 px-2 py-0.5 rounded-full flex items-center gap-1">
                                  <Sparkles size={11} />
                                  <span>Bản tốt nhất (Giữ)</span>
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        {saveError && <p id="duplicate-save-error" role="alert" className="px-5 py-2 text-sm text-rose-300">{saveError}</p>}
        {duplicateGroups.length > 0 && (
          <div className="p-5 border-t border-white/5 flex items-center justify-between bg-zinc-950">
            <span className="text-xs text-zinc-400">
              Đã chọn <strong className="text-white">{selectedToDelete.size}</strong> bài để xóa
            </span>

            <div className="flex items-center gap-3">
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
              >
                Hủy bỏ
              </button>

              <button
                onClick={handleBatchDelete}
                disabled={selectedToDelete.size === 0 || isDeleting}
                aria-describedby={saveError ? 'duplicate-save-error' : undefined}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-rose-500 to-indigo-500 hover:brightness-110 active:scale-95 text-white font-semibold text-xs shadow-lg shadow-rose-500/20 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Trash2 size={14} />
                <span>
                  {isDeleting
                    ? 'Đang xóa...'
                    : successCount !== null
                    ? `Đã xóa ${successCount} bài!`
                    : `Xóa ${selectedToDelete.size} bài trùng lặp`}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
