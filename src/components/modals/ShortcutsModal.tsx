import React from 'react';
import { X, Keyboard, ExternalLink, Sparkles, BookOpen } from 'lucide-react';

interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ShortcutItem {
  keys: string[];
  description: string;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  const handleOpenHtmlGuide = () => {
    if (window.electronAPI?.openGuide) {
      window.electronAPI.openGuide();
    } else {
      window.open('guide.html', '_blank');
    }
  };

  const sections: { title: string; shortcuts: ShortcutItem[] }[] = [
    {
      title: 'Phát nhạc & Tua bài',
      shortcuts: [
        { keys: ['Space'], description: 'Phát / Tạm dừng bài hát' },
        { keys: ['←', '→'], description: 'Tua lùi / Tua tiến 5 giây (ở lưới Album, Nghệ sĩ: chuyển trang)' },
        { keys: ['Shift', '← / →'], description: 'Tua lùi / Tua tiến 15 giây' },
        { keys: ['Ctrl', '→'], description: 'Bài tiếp theo (hoặc phím K)' },
        { keys: ['Ctrl', '←'], description: 'Bài trước đó (hoặc phím J)' },
      ],
    },
    {
      title: 'Âm lượng & Âm thanh',
      shortcuts: [
        { keys: ['↑', '↓'], description: 'Tăng / Giảm âm lượng 5%' },
        { keys: ['M'], description: 'Bật / Tắt tiếng (Mute)' },
        { keys: ['E'], description: 'Bộ cân bằng âm thanh 10-Band EQ & DSP Đèn' },
        { keys: ['S'], description: 'Hẹn giờ tắt nhạc thông minh (Sleep Timer)' },
      ],
    },
    {
      title: 'Giao diện & Chế độ xem',
      shortcuts: [
        { keys: ['L'], description: 'Lời bài hát & Karaoke 2 dòng' },
        { keys: ['V'], description: 'Ambient Visualizer (Đĩa than / Cassette / Galaxy)' },
        { keys: ['N'], description: 'Bật / Tắt Chế độ Mini Player' },
        { keys: ['Q'], description: 'Danh sách chờ (Queue Drawer)' },
        { keys: ['D'], description: 'Công cụ Dọn bài trùng lặp (Duplicate Cleaner)' },
        { keys: ['Esc'], description: 'Đóng nhanh bất kỳ cửa sổ / modal nào' },
      ],
    },
    {
      title: 'Trong Ambient Visualizer',
      shortcuts: [
        { keys: ['[', ']'], description: 'Hiệu ứng trước / hiệu ứng tiếp theo' },
        { keys: ['1 … 9', '0'], description: 'Chọn thẳng hiệu ứng theo thứ tự trên thanh chọn' },
        { keys: ['A'], description: 'Tự chọn hiệu ứng theo thể loại bài hát' },
        { keys: ['F'], description: 'Bật / Tắt toàn màn hình' },
      ],
    },
    {
      title: 'Chuyển nhanh danh mục & Tìm kiếm',
      shortcuts: [
        { keys: ['/'], description: 'Tìm kiếm bài hát (hoặc Ctrl + F)' },
        { keys: ['← / →'], description: 'Album, Nghệ sĩ: trang trước / trang sau (hoặc PageUp / PageDown)' },
        { keys: ['Shift', 'PageUp / PageDown'], description: 'Album, Nghệ sĩ: về trang đầu / trang cuối' },
        { keys: ['1'], description: 'Mục Bài hát' },
        { keys: ['2'], description: 'Mục Album' },
        { keys: ['3'], description: 'Mục Nghệ sĩ' },
        { keys: ['4'], description: 'Mục Danh sách phát (Playlists)' },
        { keys: ['5'], description: 'Mục Đài Radio' },
        { keys: ['6'], description: 'Mục Podcasts' },
        { keys: ['7'], description: 'Mục Navidrome / Subsonic' },
      ],
    },
  ];

  return (
    <div role="dialog" aria-modal="true" aria-label="Phím tắt bàn phím" tabIndex={-1} className="fixed inset-0 z-[300] flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in select-none">
      <div className="w-full max-w-3xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-white/5">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-indigo-500/20 text-indigo-400">
              <Keyboard size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base text-white">Bảng Phím Tắt Điều Hướng</h3>
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                  v{__APP_VERSION__}
                </span>
              </div>
              <p className="text-xs text-zinc-400">Điều khiển và chuyển đổi toàn bộ tính năng phần mềm không cần chuột</p>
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
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Author & Full Guide CTA Banner */}
          <div className="p-4 rounded-2xl bg-gradient-to-r from-rose-500/15 via-purple-500/15 to-indigo-500/15 border border-white/10 flex items-center justify-between flex-wrap gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-white">VT Music Player Pro</span>
                <span className="text-[10px] text-zinc-400">• Tác giả: <strong className="text-zinc-200">Vong Tình Tán Nhân</strong></span>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5">
                Đơn vị bảo trợ & phát triển:{' '}
                <a
                  href="https://vppdangngoan.shop"
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-300 font-semibold underline hover:text-white"
                >
                  VPP Đặng Ngoan (vppdangngoan.shop)
                </a>
              </p>
            </div>

            <button
              onClick={handleOpenHtmlGuide}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-indigo-500 hover:brightness-110 active:scale-95 text-white text-xs font-bold shadow-lg shadow-rose-500/20 transition-all"
            >
              <BookOpen size={14} />
              <span>Mở Hướng dẫn chi tiết (HTML) ↗</span>
            </button>
          </div>

          {/* Shortcuts Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {sections.map((sec, i) => (
              <div key={i} className="p-4 rounded-2xl bg-zinc-900/50 border border-white/5 space-y-2.5">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-rose-400 flex items-center gap-1.5">
                  <Sparkles size={12} />
                  <span>{sec.title}</span>
                </h4>

                <div className="space-y-1.5">
                  {sec.shortcuts.map((sc, j) => (
                    <div
                      key={j}
                      className="flex items-center justify-between text-xs py-1 px-2 rounded-lg hover:bg-white/5 transition-colors"
                    >
                      <span className="text-zinc-300">{sc.description}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {sc.keys.map((k, kIdx) => (
                          <kbd
                            key={kIdx}
                            className="px-2 py-0.5 rounded-md bg-zinc-800 border border-white/10 text-[11px] font-mono font-bold text-white shadow-sm"
                          >
                            {k}
                          </kbd>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-white/5 flex items-center justify-between bg-zinc-950 text-xs text-zinc-500">
          <span>Nhấn <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-white/10">F1</kbd> hoặc <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-white/10">?</kbd> để bật/tắt bảng này</span>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-white text-zinc-950 font-bold hover:bg-zinc-200 transition-colors"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
