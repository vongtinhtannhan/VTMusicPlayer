import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { Track } from '../../types';
import { useLibraryStore } from '../../stores/useLibraryStore';

interface Props {
  tracks: Track[];
  title: string;
  onClose: () => void;
  /** Gọi sau khi lưu, kèm các trường đã đổi (để màn hình chi tiết chuyển sang tên mới). */
  onSaved?: (changes: { artist?: string; album?: string }) => void;
}

/** Sửa cùng lúc một số trường thẻ cho nhiều bài (cả album / cả nghệ sĩ). Trường để trống = giữ nguyên. */
export const BatchTagEditorModal: React.FC<Props> = ({ tracks, title, onClose, onSaved }) => {
  const update = useLibraryStore((s) => s.updateTracksMetadata);
  const editable = tracks.filter((t) => t.source === 'local');
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [genre, setGenre] = useState('');
  const [year, setYear] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const input = 'w-full bg-zinc-900 border border-white/10 rounded-lg px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-rose-500/50';

  const submit = async () => {
    const yearNumber = year.trim() ? Number(year) : undefined;
    if (yearNumber !== undefined && (!Number.isInteger(yearNumber) || yearNumber < 1000 || yearNumber > 2200)) {
      setError('Năm không hợp lệ.');
      return;
    }
    if (!artist.trim() && !album.trim() && !genre.trim() && yearNumber === undefined) {
      setError('Hãy nhập ít nhất một trường cần đổi.');
      return;
    }
    setSaving(true);
    try {
      await update(editable.map((t) => t.id), { artist, album, genre, year: yearNumber });
      onSaved?.({ artist: artist.trim() || undefined, album: album.trim() || undefined });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không lưu được thay đổi.');
      setSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Sửa thẻ hàng loạt" className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-md bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-bold text-base text-white">Sửa thẻ hàng loạt</h3>
            <p className="text-xs text-zinc-400 truncate">{title} · {editable.length} bài. Để trống trường nào thì giữ nguyên trường đó.</p>
          </div>
          <button onClick={onClose} aria-label="Đóng" className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"><X size={18} /></button>
        </div>
        <div className="space-y-2.5">
          <input className={input} value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Nghệ sĩ" maxLength={200} aria-label="Nghệ sĩ" />
          <input className={input} value={album} onChange={(e) => setAlbum(e.target.value)} placeholder="Album" maxLength={200} aria-label="Album" />
          <input className={input} value={genre} onChange={(e) => setGenre(e.target.value)} placeholder="Thể loại" maxLength={100} aria-label="Thể loại" />
          <input className={input} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="Năm phát hành" inputMode="numeric" aria-label="Năm phát hành" />
        </div>
        <p className="text-[11px] text-zinc-500">Chỉ đổi thông tin trong thư viện ứng dụng; tệp nhạc gốc không bị sửa. Bài từ máy chủ Subsonic bị bỏ qua.</p>
        {error && <p className="text-xs text-rose-400" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs">Hủy</button>
          <button onClick={() => void submit()} disabled={saving || editable.length === 0}
            className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-50 text-white text-xs font-semibold">Áp dụng cho {editable.length} bài</button>
        </div>
      </div>
    </div>
  );
};
