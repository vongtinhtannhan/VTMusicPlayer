import React, { useEffect, useState } from 'react';
import { X, Download, Copy, Check, Loader2 } from 'lucide-react';
import { renderAlbumShareImage, type AlbumShareInfo } from '../../services/albumShareImage';

interface AlbumShareModalProps {
  info: AlbumShareInfo;
  onClose: () => void;
}

const safeName = (value: string) => value.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'album';

export const AlbumShareModal: React.FC<AlbumShareModalProps> = ({ info, onClose }) => {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl = '';
    (async () => {
      let result: Blob;
      try {
        result = await renderAlbumShareImage(info);
      } catch {
        // Ảnh bìa từ máy chủ ngoài có thể bị chặn xuất; thử lại không kèm bìa.
        if (!info.coverTrack) throw new Error('Không tạo được ảnh.');
        result = await renderAlbumShareImage({ ...info, coverTrack: undefined });
        if (!cancelled) setNote('Không đọc được ảnh bìa nên ảnh được tạo với bìa mặc định.');
      }
      if (cancelled) return;
      objectUrl = URL.createObjectURL(result);
      setBlob(result);
      setUrl(objectUrl);
    })().catch((e) => {
      if (!cancelled) setError(e instanceof Error ? e.message : 'Không tạo được ảnh.');
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [info]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = () => {
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName(info.album)} - chia se.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const copy = async () => {
    if (!blob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setNote('Không sao chép được vào clipboard. Hãy dùng nút Lưu ảnh.');
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Ảnh chia sẻ album" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 select-none">
      <div className="w-full max-w-xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl p-5 flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between pb-3 shrink-0">
          <h3 className="font-bold text-base text-white">Ảnh chia sẻ album</h3>
          <button onClick={onClose} aria-label="Đóng" className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 min-h-[240px] overflow-y-auto rounded-2xl bg-zinc-900/60 border border-white/5 flex items-center justify-center">
          {error ? (
            <p className="text-xs text-rose-300 p-6" role="alert">{error}</p>
          ) : url ? (
            <img src={url} alt={`Ảnh chia sẻ album ${info.album}`} className="w-full h-auto" />
          ) : (
            <div className="flex items-center gap-2 text-xs text-zinc-400 p-10">
              <Loader2 size={16} className="animate-spin" /> Đang tạo ảnh…
            </div>
          )}
        </div>

        {note && <p className="text-[11px] text-amber-300/90 mt-2" role="status">{note}</p>}

        <div className="flex items-center justify-end gap-2 pt-4 shrink-0">
          <button onClick={copy} disabled={!blob} className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors disabled:opacity-40">
            {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
            {copied ? 'Đã sao chép' : 'Sao chép ảnh'}
          </button>
          <button onClick={save} disabled={!blob} className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-zinc-950 text-xs font-semibold hover:bg-zinc-200 transition-colors disabled:opacity-40">
            <Download size={14} /> Lưu ảnh PNG
          </button>
        </div>
      </div>
    </div>
  );
};
