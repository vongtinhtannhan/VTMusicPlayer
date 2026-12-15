import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, Server } from 'lucide-react';
import { useLibraryStore, type SearchScope } from '../../stores/useLibraryStore';
import { useSubsonicStore } from '../../stores/useSubsonicStore';

const SCOPES: Array<{ id: SearchScope; label: string; placeholder: string }> = [
  { id: 'all', label: 'Tất cả', placeholder: 'Tìm kiếm bài hát, ca sĩ, album...' },
  { id: 'title', label: 'Bài hát', placeholder: 'Tìm theo tên bài hát...' },
  { id: 'artist', label: 'Nghệ sĩ', placeholder: 'Tìm theo nghệ sĩ...' },
  { id: 'album', label: 'Album', placeholder: 'Tìm theo album...' },
  { id: 'genre', label: 'Thể loại', placeholder: 'Tìm theo thể loại...' },
];

interface HeaderProps {
  onOpenShortcuts?: () => void;
}

export const Header: React.FC<HeaderProps> = () => {
  const searchQuery = useLibraryStore((s) => s.searchQuery);
  const setSearchQuery = useLibraryStore((s) => s.setSearchQuery);
  const searchScope = useLibraryStore((s) => s.searchScope);
  const setSearchScope = useLibraryStore((s) => s.setSearchScope);
  const selectedGenre = useLibraryStore((s) => s.selectedGenre);
  const setSelectedGenre = useLibraryStore((s) => s.setSelectedGenre);
  const tracks = useLibraryStore((s) => s.tracks);
  const activeTab = useLibraryStore((s) => s.activeTab);
  const setActiveTab = useLibraryStore((s) => s.setActiveTab);

  const isSubsonicConnected = useSubsonicStore((s) => s.config.connected);

  // Extract unique genres
  const genres = useMemo(() => Array.from(
    new Set(tracks.map((t) => t.genre).filter(Boolean) as string[])
  ).slice(0, 5), [tracks]);

  const [isScopeOpen, setIsScopeOpen] = useState(false);
  const scopeRef = useRef<HTMLDivElement>(null);
  const scope = SCOPES.find((item) => item.id === searchScope) ?? SCOPES[0];

  // The filter list closes on an outside click or Esc.
  useEffect(() => {
    if (!isScopeOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!scopeRef.current?.contains(e.target as Node)) setIsScopeOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setIsScopeOpen(false); }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [isScopeOpen]);

  const showSongs = () => {
    if (activeTab === 'home' || activeTab === 'playlists' || activeTab === 'albums'
      || activeTab === 'artists' || activeTab === 'library') setActiveTab('songs');
  };

  return (
    <header className="relative z-30 h-16 px-6 flex items-center justify-between border-b border-white/5 bg-zinc-950/40 backdrop-blur-md shrink-0">
      {/* Search Input */}
      <div className="flex items-center gap-4 flex-1 max-w-md">
        <div className="relative w-full">
          <Search
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
          />
          <input
            type="text"
            placeholder={scope.placeholder}
            aria-label={`Tìm kiếm (${scope.label})`}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value.trim()) showSongs();
            }}
            className="w-full pl-10 pr-32 py-2 bg-zinc-900/80 hover:bg-zinc-900 focus:bg-zinc-900 rounded-full text-xs text-white placeholder-zinc-500 border border-white/5 focus:border-rose-500/50 outline-none transition-all duration-200"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              aria-label="Xóa nội dung tìm kiếm"
              className="absolute right-[6.75rem] top-1/2 -translate-y-1/2 text-xs text-zinc-400 hover:text-white"
            >
              ✕
            </button>
          )}

          {/* Search scope filter (default: all) */}
          <div ref={scopeRef} className="absolute right-1.5 top-1/2 -translate-y-1/2">
            <button
              onClick={() => setIsScopeOpen((open) => !open)}
              aria-haspopup="listbox"
              aria-expanded={isScopeOpen}
              title="Chọn nơi tìm kiếm"
              className={`flex items-center gap-1 rounded-full py-1 pl-2.5 pr-1.5 text-[11px] font-semibold transition-colors ${
                searchScope === 'all'
                  ? 'bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white'
                  : 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
              }`}
            >
              <span>{scope.label}</span>
              <ChevronDown size={12} className={`transition-transform ${isScopeOpen ? 'rotate-180' : ''}`} />
            </button>
            {isScopeOpen && (
              <ul
                role="listbox"
                aria-label="Tìm kiếm theo"
                className="vt-speed-pop absolute right-0 top-full z-50 mt-2 w-40 rounded-xl border border-white/10 bg-zinc-900/95 p-1 shadow-2xl backdrop-blur-xl"
                style={{ transformOrigin: 'top right' }}
              >
                {SCOPES.map((item) => (
                  <li key={item.id} role="option" aria-selected={item.id === searchScope}>
                    <button
                      onClick={() => {
                        setSearchScope(item.id);
                        setIsScopeOpen(false);
                        if (searchQuery.trim()) showSongs();
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs transition-colors ${
                        item.id === searchScope ? 'bg-white/10 font-semibold text-white' : 'text-zinc-300 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      {item.label}
                      {item.id === searchScope && <Check size={13} className="text-rose-400" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Genre Filter Pills */}
      <div className="hidden lg:flex items-center gap-2 mx-4 overflow-x-auto py-1">
        <button
          onClick={() => {
            setSelectedGenre(null);
            showSongs();
          }}
          className={`px-3 py-1 rounded-full text-xs font-medium transition-all ${
            selectedGenre === null
              ? 'bg-white text-zinc-950 font-semibold'
              : 'bg-zinc-900 text-zinc-400 hover:text-white hover:bg-zinc-800'
          }`}
        >
          Tất cả
        </button>
        {genres.map((g) => (
          <button
            key={g}
            onClick={() => {
              setSelectedGenre(g === selectedGenre ? null : g);
              showSongs();
            }}
            className={`px-3 py-1 rounded-full text-xs font-medium transition-all ${
              selectedGenre === g
                ? 'bg-rose-500 text-white font-semibold'
                : 'bg-zinc-900 text-zinc-400 hover:text-white hover:bg-zinc-800'
            }`}
          >
            {g}
          </button>
        ))}
      </div>

      {/* Status & Quick Toggles */}
      <div className="flex items-center gap-3">
        {isSubsonicConnected && (
          <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs">
            <Server size={13} />
            <span>Navidrome</span>
          </div>
        )}

      </div>
    </header>
  );
};
