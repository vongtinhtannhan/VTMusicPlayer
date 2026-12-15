import React from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Trash2, X } from 'lucide-react';

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  itemName: string;
  itemType: 'bài hát' | 'album' | 'nghệ sĩ' | 'thư mục' | 'tệp';
  itemCount?: number;
  onConfirm: () => void;
  onClose: () => void;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  itemName,
  itemType,
  itemCount,
  onConfirm,
  onClose,
}) => {
  if (!isOpen) return null;

  return createPortal(
    <div
      onClick={onClose}
      role="dialog" aria-modal="true" aria-label="Xác nhận xóa" tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl overflow-hidden p-6 flex flex-col animate-in zoom-in-95 duration-200"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-white/5">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-rose-500/20 text-rose-400">
              <AlertTriangle size={18} />
            </div>
            <h3 className="font-bold text-sm text-white">Xóa khỏi thư viện</h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Content */}
        <div className="my-5 space-y-3">
          <p className="text-xs text-zinc-300 leading-relaxed">
            Bạn có chắc chắn muốn xóa {itemType}:
          </p>

          <div className="p-3.5 rounded-2xl bg-zinc-900/60 border border-white/5">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                {itemType}
              </span>
              {itemCount !== undefined && itemCount > 1 && (
                <span className="text-[10px] font-mono text-zinc-400">
                  {itemCount} bài hát
                </span>
              )}
            </div>
            <p className="font-bold text-sm text-white truncate">{itemName}</p>
          </div>

          <p className="text-[11px] text-zinc-400 leading-relaxed">
            {itemType === 'thư mục'
              ? `Thư mục và ${itemCount ?? 0} bài hát hiển thị trong thư mục sẽ được gỡ khỏi thư viện.`
              : itemType === 'album' || itemType === 'nghệ sĩ'
                ? `Thao tác này sẽ gỡ toàn bộ ${itemCount || 'các'} bài hát thuộc ${itemType} này khỏi thư viện.`
              : 'Bài hát này sẽ được gỡ bỏ khỏi thư viện và các danh sách phát.'}
          </p>

          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-200/90 leading-relaxed">
            💡 <strong>An toàn dữ liệu:</strong> Thao tác này chỉ gỡ thông tin trong phần mềm, <strong>không làm mất tệp nhạc gốc</strong> trên ổ đĩa máy tính của bạn.
          </div>
        </div>

        {/* Actions */}
        <div className="flex justify-end gap-2.5 pt-3 border-t border-white/5">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors"
          >
            Hủy bỏ
          </button>
          <button
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-400 text-white text-xs font-semibold shadow-lg shadow-rose-500/20 transition-all"
          >
            <Trash2 size={14} />
            <span>Xác nhận xóa</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
