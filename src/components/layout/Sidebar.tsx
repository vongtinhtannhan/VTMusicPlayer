import { askText } from '../../stores/usePromptStore';
import React, { useEffect, useRef, useState } from 'react';
import {
  Music2,
  House,
  Disc3,
  Mic2,
  ListMusic,
  Server,
  FolderPlus,
  Plus,
  Settings,
  Flame,
  Radio,
  Mic,
  Smartphone,
  Keyboard,
  Download,
} from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useSubsonicStore } from '../../stores/useSubsonicStore';
import type { ActiveTab } from '../../types';
// 128 px copy: the logo is shown at 40-64 px (the 1024 px original is ~1.5 MB).
import appLogo from '../../assets/logo-128.png';
import { pickAndScanMusicFolder } from '../../utils/fileScanner';
import { checkForUpdate, type AppUpdate } from '../../services/updateCheck';

// The app can stay in the tray for days, so look again now and then.
const UPDATE_CHECK_INTERVAL = 6 * 60 * 60 * 1000;

interface SidebarProps {
  onOpenSettings: () => void;
  onOpenStats?: () => void;
  onOpenRemote?: () => void;
  onOpenShortcuts?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  onOpenSettings,
  onOpenStats,
  onOpenRemote,
  onOpenShortcuts,
}) => {
  const activeTab = useLibraryStore((s) => s.activeTab);
  const setActiveTab = useLibraryStore((s) => s.setActiveTab);
  const activePlaylistId = useLibraryStore((s) => s.activePlaylistId);
  const openPlaylist = useLibraryStore((s) => s.openPlaylist);
  const playlists = useLibraryStore((s) => s.playlists);
  const createPlaylist = useLibraryStore((s) => s.createPlaylist);
  const importFiles = useLibraryStore((s) => s.importFiles);
  const isSubsonicConnected = useSubsonicStore((s) => s.config.connected);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const [update, setUpdate] = useState<AppUpdate | null>(null);
  useEffect(() => {
    const check = () => void checkForUpdate(__APP_VERSION__).then((found) => { if (found) setUpdate(found); });
    check();
    const timer = window.setInterval(check, UPDATE_CHECK_INTERVAL);
    return () => window.clearInterval(timer);
  }, []);

  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode; badge?: string }[] = [
    { id: 'home', label: 'Trang chủ', icon: <House size={18} /> },
    { id: 'songs', label: 'Tất cả bài hát', icon: <Music2 size={18} /> },
    { id: 'albums', label: 'Album', icon: <Disc3 size={18} /> },
    { id: 'artists', label: 'Nghệ sĩ', icon: <Mic2 size={18} /> },
    { id: 'playlists', label: 'Danh sách phát', icon: <ListMusic size={18} /> },
    { id: 'radio', label: 'Đài Radio 24/7', icon: <Radio size={18} />, badge: 'Live' },
    { id: 'podcasts', label: 'Kênh Podcasts', icon: <Mic size={18} /> },
    {
      id: 'subsonic',
      label: 'Navidrome Server',
      icon: <Server size={18} />,
      badge: isSubsonicConnected ? 'Online' : undefined,
    },
  ];

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      await importFiles(Array.from(e.target.files)).catch(console.warn);
      e.target.value = '';
    }
  };

  const handleFolderClick = async () => {
    if (window.electronAPI?.selectMusicFolder) {
      await pickAndScanMusicFolder(importFiles).catch(console.warn);
    } else {
      folderInputRef.current?.click();
    }
  };

  const handleCreatePlaylist = async () => {
    const name = await askText({ title: 'Tên danh sách phát mới', initial: 'Playlist của tôi' });
    if (name) {
      const playlist = await createPlaylist(name).catch(() => null);
      if (playlist) openPlaylist(playlist.id);
    }
  };

  return (
    <aside className="w-64 flex h-full min-h-0 flex-col overflow-hidden bg-zinc-950/80 border-r border-white/5 backdrop-blur-xl shrink-0 select-none">
      {/* Brand Header */}
      <div className="shrink-0 p-6 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <img
            src={appLogo}
            alt="VT Music Player"
            className="w-10 h-10 rounded-xl object-cover shadow-lg shadow-purple-500/25 border border-white/10"
          />
          <div>
            <h1 className="font-bold text-base tracking-tight text-white flex items-center gap-1.5 whitespace-nowrap">
              VT Player
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-400 border border-rose-500/20">
                PRO
              </span>
              <span className="text-[10px] font-medium text-zinc-500">v{__APP_VERSION__}</span>
            </h1>
            <p className="text-[11px] text-zinc-400">Âm nhạc & Podcast đỉnh cao</p>
          </div>
        </div>
      </div>

      {update && (
        // Electron hands target="_blank" links to the system browser.
        <a
          href={update.pageUrl}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 mx-3 mb-2 flex items-center gap-2.5 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 hover:bg-rose-500/20 hover:text-white transition-colors"
        >
          <Download size={16} className="shrink-0" />
          <span className="text-xs leading-tight">
            <span className="block font-semibold">Có phiên bản mới {update.version}</span>
            <span className="block text-[11px] text-zinc-400">Bấm để mở trang tải về</span>
          </span>
        </a>
      )}

      {/* Scrollable menu content: navigation, import actions, and playlists. */}
      <div
        role="region"
        aria-label="Nội dung menu"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-500/60"
      >
        {/* Main Navigation */}
        <div className="px-3 py-2 space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 px-3 py-1.5">
            Khám phá
          </div>
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                data-preload={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group ${
                  isActive
                    ? 'vt-nav-active bg-gradient-to-r from-rose-500/15 to-indigo-500/10 text-white font-semibold border border-white/10'
                    : 'text-zinc-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`transition-colors duration-200 ${
                      isActive ? 'text-rose-400' : 'text-zinc-400 group-hover:text-white'
                    }`}
                  >
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </div>
                {item.badge && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-400 border border-rose-500/20 font-medium">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Import Actions */}
        <div className="px-3 py-3">
          <div className="p-3 rounded-2xl bg-zinc-900/60 border border-white/5 space-y-2">
            <div className="text-xs font-semibold text-zinc-300 flex items-center justify-between">
              <span>Thư viện cục bộ</span>
              <FolderPlus size={14} className="text-zinc-400" />
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Hỗ trợ nạp cả file nhạc & file lời <span className="text-rose-400 font-mono">.lrc</span>
            </p>
            <button
              onClick={() => setActiveTab('library')}
              aria-current={activeTab === 'library' ? 'page' : undefined}
              className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-semibold ${activeTab === 'library' ? 'bg-rose-500/20 text-rose-200' : 'bg-white/5 text-zinc-200 hover:bg-white/10'}`}
            >
              <ListMusic size={15} /> Quản lý thư viện
            </button>
            <div className="flex gap-1.5 pt-1">
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 py-1.5 px-2 text-xs font-medium rounded-lg bg-white/10 hover:bg-white/15 text-white transition-colors text-center"
              >
                Chọn tệp
              </button>
              <button
                onClick={handleFolderClick}
                className="flex-1 py-1.5 px-2 text-xs font-medium rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 transition-colors text-center"
                title="Thêm thư mục nhạc (Quét tất cả thư mục con)"
              >
                Thư mục (+con)
              </button>
            </div>
          </div>

          {/* Hidden inputs */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="audio/*,.mp3,.flac,.wav,.m4a,.aac,.ogg,.oga,.opus,.wma,.alac,.aiff,.aif,.ape,.mp4,.webm,.lrc,.txt"
            className="hidden"
            onChange={handleFileChange}
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            // @ts-expect-error directory support
            webkitdirectory=""
            directory=""
            className="hidden"
            onChange={handleFileChange}
          />
        </div>

        {/* Playlists Section */}
        <div className="px-3 py-2 space-y-1">
          <div className="flex items-center justify-between px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            <span>Playlist cá nhân</span>
            <button
              onClick={handleCreatePlaylist}
              className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
              title="Tạo danh sách phát"
            >
              <Plus size={14} />
            </button>
          </div>

          {playlists.length === 0 ? (
            <div className="px-3 py-2 text-xs text-zinc-400 italic">
              Chưa có playlist nào
            </div>
          ) : (
            playlists.map((pl) => (
              <button
                key={pl.id}
                onClick={() => openPlaylist(pl.id)}
                aria-current={activeTab === 'playlists' && activePlaylistId === pl.id ? 'page' : undefined}
                className={`w-full text-left px-3 py-2 rounded-xl text-xs hover:text-white hover:bg-white/5 transition-colors flex items-center justify-between group truncate ${activeTab === 'playlists' && activePlaylistId === pl.id ? 'bg-rose-500/15 text-rose-200' : 'text-zinc-400'}`}
              >
                <span className="truncate">{pl.name}</span>
                <span className="text-[10px] text-zinc-400 group-hover:text-zinc-400">
                  {pl.trackIds.length} bài
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {/* Footer / Utilities & Settings */}
      <div className="shrink-0 p-3 border-t border-white/5 space-y-1">
        {onOpenStats && (
          <button
            onClick={onOpenStats}
            data-preload="stats"
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <Flame size={16} className="text-amber-400" />
            <span>Thống kê thói quen (Wrapped)</span>
          </button>
        )}

        {onOpenRemote && (
          <button
            onClick={onOpenRemote}
            data-preload="remote"
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <Smartphone size={16} className="text-indigo-400" />
            <span>Điều khiển bằng điện thoại</span>
          </button>
        )}

        {onOpenShortcuts && (
          <button
            onClick={onOpenShortcuts}
            data-preload="shortcuts"
            className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <div className="flex items-center gap-3">
              <Keyboard size={16} className="text-purple-400" />
              <span>Phím tắt & Hướng dẫn</span>
            </div>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-white/5">
              F1
            </span>
          </button>
        )}

        <button
          onClick={onOpenSettings}
          data-preload="settings"
          className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-medium text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
        >
          <Settings size={16} />
          <span>Cài đặt & Máy chủ</span>
        </button>
      </div>
    </aside>
  );
};
