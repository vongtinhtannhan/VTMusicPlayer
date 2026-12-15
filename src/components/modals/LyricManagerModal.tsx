import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, FileText, Upload, ClipboardCheck, Sparkles, Check } from 'lucide-react';
import { useLyricsStore } from '../../stores/useLyricsStore';
import { runLoading } from '../../stores/useLoadingTasks';
import type { Track } from '../../types';

interface LyricManagerModalProps {
  track: Track | null;
  isOpen: boolean;
  onClose: () => void;
}

export const LyricManagerModal: React.FC<LyricManagerModalProps> = ({ track, isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<'upload' | 'paste'>('upload');
  const [pastedText, setPastedText] = useState('');
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');

  const loadCustomLrcFile = useLyricsStore((s) => s.loadCustomLrcFile);
  const saveManualLyrics = useLyricsStore((s) => s.saveManualLyrics);

  if (!isOpen || !track) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setSaveError('');
      if (!await runLoading('Đang nạp tệp lời bài hát…', () => loadCustomLrcFile(file, track))) {
        setSaveError('Không thể đọc hoặc lưu tệp lời bài hát này.');
        return;
      }
      setSuccessMessage(`Đã nạp thành công tệp: ${file.name}`);
      setTimeout(() => {
        setSuccessMessage(null);
        onClose();
      }, 1200);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const file = e.dataTransfer.files[0];
      setSaveError('');
      if (!await runLoading('Đang nạp tệp lời bài hát…', () => loadCustomLrcFile(file, track))) {
        setSaveError('Không thể đọc hoặc lưu tệp lời bài hát này.');
        return;
      }
      setSuccessMessage(`Đã nạp thành công tệp: ${file.name}`);
      setTimeout(() => {
        setSuccessMessage(null);
        onClose();
      }, 1200);
    }
  };

  const handleSavePasted = async () => {
    if (!pastedText.trim()) return;
    setSaveError('');
    try {
      await runLoading('Đang lưu lời bài hát…', () => saveManualLyrics(track, pastedText));
    } catch {
      setSaveError('Không thể lưu lời bài hát. Hãy thử lại.');
      return;
    }
    setSuccessMessage('Đã lưu lời bài hát thành công!');
    setTimeout(() => {
      setSuccessMessage(null);
      setPastedText('');
      onClose();
    }, 1200);
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Quản lý lời bài hát" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none">
      <div className="w-full max-w-xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl p-6 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/5">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-gradient-to-tr from-rose-500 to-indigo-500 text-white">
              <FileText size={18} />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">Thêm lời bài hát (Lyrics)</h3>
              <p className="text-xs text-zinc-400">
                Cho bài hát: <span className="text-white font-medium">{track.title}</span> - {track.artist}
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

        {/* Tab Selector */}
        <div className="flex gap-2 my-4">
          <button
            onClick={() => setActiveTab('upload')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all ${
              activeTab === 'upload'
                ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20'
                : 'bg-zinc-900 text-zinc-400 hover:text-white hover:bg-zinc-800'
            }`}
          >
            <Upload size={14} />
            <span>Chọn tệp .lrc / .txt</span>
          </button>
          <button
            onClick={() => setActiveTab('paste')}
            className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all ${
              activeTab === 'paste'
                ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20'
                : 'bg-zinc-900 text-zinc-400 hover:text-white hover:bg-zinc-800'
            }`}
          >
            <ClipboardCheck size={14} />
            <span>Dán nội dung lời</span>
          </button>
        </div>

        {/* Success Alert */}
        {saveError && <p role="alert" className="mb-4 text-sm text-rose-300">{saveError}</p>}
        {successMessage && (
          <div className="mb-4 p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-2 animate-in fade-in">
            <Check size={16} />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Body */}
        {activeTab === 'upload' ? (
          <div
            onDrop={handleDrop}
            onDragOver={(e) => e.preventDefault()}
            className="p-8 border-2 border-dashed border-white/10 hover:border-rose-500/40 rounded-2xl bg-zinc-900/30 hover:bg-zinc-900/50 flex flex-col items-center justify-center text-center transition-all cursor-pointer group"
          >
            <div className="w-14 h-14 rounded-2xl bg-white/5 group-hover:bg-rose-500/10 flex items-center justify-center text-zinc-400 group-hover:text-rose-400 transition-colors mb-3">
              <Upload size={24} />
            </div>
            <h4 className="text-sm font-bold text-white mb-1">Kéo thả tệp lời bài hát vào đây</h4>
            <p className="text-xs text-zinc-400 max-w-xs mb-4">
              Hỗ trợ định dạng chuẩn <code className="text-rose-400">.lrc</code> (đồng bộ karaoke) hoặc <code className="text-zinc-300">.txt</code> (lời chay)
            </p>
            <label className="cursor-pointer px-5 py-2.5 rounded-full bg-white text-zinc-950 font-semibold text-xs hover:bg-zinc-200 transition-all shadow-md">
              Chọn tệp từ máy tính
              <input
                type="file"
                accept=".lrc,.txt"
                className="hidden"
                onChange={handleFileUpload}
              />
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Dán lời bài hát vào khung dưới đây:</span>
              <span className="text-zinc-500">Hỗ trợ timestamp [00:12.34] hoặc lời thường</span>
            </div>
            <textarea
              rows={8}
              placeholder="[00:15.20] Dòng lời bài hát 1&#10;[00:20.50] Dòng lời bài hát 2&#10;..."
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              className="w-full p-3.5 rounded-2xl bg-zinc-900 border border-white/10 text-xs font-mono text-zinc-200 outline-none focus:border-rose-500 resize-none"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-white/10 text-xs font-medium text-white hover:bg-white/15"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleSavePasted}
                disabled={!pastedText.trim()}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-indigo-500 text-white text-xs font-semibold hover:brightness-110 disabled:opacity-40 transition-all"
              >
                Lưu lời vào bài hát
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
