import React, { Suspense, lazy, memo, useCallback, useDeferredValue, useEffect, useMemo, useState, useRef } from 'react';
import { LoadingFallback } from '../ui/LoadingStatus';
import { StarRating } from '../ui/StarRating';
import {
  Play,
  Pause,
  Clock,
  Heart,
  Music,
  UploadCloud,
  Edit3,
  Info,
  Trash2,
  Copy,
  FolderPlus,
  ArrowDownAZ,
} from 'lucide-react';
import { useLibraryStore, type SearchScope } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { offerUndo } from '../../stores/useToastStore';
import { pop } from '../../utils/motion';

import type { Track } from '../../types';
import {
  formatTime,
  formatFileSize,
  formatSampleRate,
  getAudioQualityInfo,
  formatAudioSummary,
} from '../../utils/format';
import { getFilesFromDataTransfer, pickAndScanMusicFolder } from '../../utils/fileScanner';
import { TrackCover } from '../ui/TrackCover';
import { trackDisplayTitle } from '../../utils/trackText';
import {
  buildSearchKey,
  createSearchIndex,
  compareVi,
  matchesQuery,
  parseQuery,
  type SearchKey,
  type SearchRow,
} from '../../utils/search';
import { useVirtualRange } from '../../utils/useVirtualRange';

const ALPHABET = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

// Dialogs load on first use.
const TagEditorModal = lazy(() => import('../modals/TagEditorModal').then((m) => ({ default: m.TagEditorModal })));
import { LazyAudioSpecsModal } from '../modals/LazyAudioSpecsModal';
const DuplicateCleanerModal = lazy(() => import('../modals/DuplicateCleanerModal').then((m) => ({ default: m.DuplicateCleanerModal })));

const SEARCH_FIELD: Record<SearchScope, number | undefined> = { all: undefined, title: 0, artist: 1, album: 2, genre: 3 };
const scopedKeys = new WeakMap<object, Map<number, SearchKey>>();
/** Search key of one field of a row, built once and kept with the row. */
function scopedKey(row: SearchRow, field: number): SearchKey {
  let perField = scopedKeys.get(row);
  if (!perField) scopedKeys.set(row, perField = new Map());
  let key = perField.get(field);
  if (!key) perField.set(field, key = buildSearchKey(row.fields[field]));
  return key;
}

// Kept outside the view: rebuilding these on every visit froze large libraries for a moment.
const searchIndex = createSearchIndex<Track>((t) => [
  trackDisplayTitle(t), t.artist, t.album, t.genre, t.fileName,
]);
const tracksById = new WeakMap<readonly Track[], Map<string, Track>>();
function trackMap(tracks: readonly Track[]): Map<string, Track> {
  let map = tracksById.get(tracks);
  if (!map) tracksById.set(tracks, map = new Map(tracks.map((t) => [t.id, t])));
  return map;
}
const sortedByTitle = new WeakMap<readonly SearchRow[], readonly SearchRow[]>();
function sortRows(rows: readonly SearchRow[]): readonly SearchRow[] {
  let sorted = sortedByTitle.get(rows);
  if (!sorted) sortedByTitle.set(rows, sorted = [...rows].sort((a, b) => compareVi(a.sortTitle, b.sortTitle)));
  return sorted;
}

const WARM_SLICE = 500;
/** Index the library in small idle slices, so the first visit does not have to. */
export function warmSongIndex(): () => void {
  let handle = 0;
  let source: readonly Track[] | undefined;
  let at = 0;
  const step = () => {
    handle = 0;
    const { tracks } = useLibraryStore.getState();
    if (tracks !== source) { source = tracks; at = 0; }
    searchIndex.warm(tracks.slice(at, at + WARM_SLICE));
    at += WARM_SLICE;
    if (at < tracks.length) schedule();
  };
  const schedule = () => { handle ||= requestIdleCallback(step); };
  schedule();
  return () => { if (handle) cancelIdleCallback(handle); };
}

/** Holds the place of an icon that is still invisible. */
const ICON_SPACE = <span aria-hidden="true" className="block h-3.5 w-3.5" />;

interface SongRowProps {
  track: Track;
  index: number;
  isCurrent: boolean;
  isPlaying: boolean;
  onPlay: (track: Track, index: number) => void;
  onInspect: (track: Track) => void;
  onEdit: (track: Track) => void;
}

/**
 * One row, re-rendered only when its own song changes. Icons that show on hover or keyboard focus
 * are drawn on the first of those: creating them for every row made fast scrolling stutter. Their
 * buttons are always there, so keyboard and screen reader use does not change.
 */
const SongRow = memo<SongRowProps>(({ track, index, isCurrent, isPlaying, onPlay, onInspect, onEdit }) => {
  const [revealed, setRevealed] = useState(false);
  const reveal = () => setRevealed(true);
  const { openArtist, openAlbum, setRating, toggleFavorite, removeTrackWithUndo } = useLibraryStore.getState();
  const quality = getAudioQualityInfo(track);
  return (
    <div
      onDoubleClick={() => onPlay(track, index)}
      onMouseEnter={reveal}
      onFocus={reveal}
      style={{ top: `${index * 68}px`, height: '64px' }}
      className={`songs-row absolute left-0 right-0 grid grid-cols-[40px_minmax(180px,2fr)_minmax(110px,1fr)_minmax(160px,1.4fr)_75px_105px] gap-4 items-center px-4 py-2 rounded-xl text-xs transition-all duration-150 group ${
        isCurrent
          ? 'bg-rose-500/10 text-white font-medium border border-rose-500/20 shadow-sm'
          : 'hover:bg-white/5 text-zinc-300'
      }`}
    >
      {/* Track Number / Play state icon */}
      <div className="text-center font-mono text-zinc-500 flex items-center justify-center">
        <span className="group-hover:hidden">
          {isPlaying ? (
            <span aria-label="Đang phát" role="img" className="flex h-3 items-end gap-0.5 text-rose-400">
              {[0, 0.3, 0.6].map((delay) => (
                <i key={delay} className="vt-mini-bar block h-full w-0.5 rounded-full bg-current" style={{ animationDelay: `${delay}s` }} />
              ))}
            </span>
          ) : (
            index + 1
          )}
        </span>
        <button
          onClick={() => onPlay(track, index)}
          className="hidden group-hover:flex group-focus-within:flex items-center justify-center text-white"
          aria-label={`Phát ${track.title}`}
        >
          {!revealed ? null : isPlaying ? (
            <Pause size={14} className="fill-current" />
          ) : (
            <Play size={14} className="fill-current ml-0.5" />
          )}
        </button>
      </div>

      {/* Title & Artist & Album Cover */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-lg overflow-hidden bg-zinc-900 border border-white/5 shrink-0">
          <TrackCover
            track={track}
            size={96}
            alt={track.album}
            className="w-full h-full object-cover"
            fallback={
              <div className="w-full h-full flex items-center justify-center text-zinc-600 bg-zinc-900">
                <Music size={16} />
              </div>
            }
          />
        </div>
        <div className="min-w-0">
          <p
            className={`truncate font-semibold ${
              isCurrent ? 'text-rose-400' : 'text-white'
            }`}
          >
            {trackDisplayTitle(track)}
          </p>
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              onClick={(e) => {
                e.stopPropagation();
                openArtist(track.artist);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              className="text-[11px] text-zinc-400 truncate hover:text-white hover:underline text-left min-w-0"
              title={`Xem nghệ sĩ ${track.artist}`}
            >
              {track.artist}
            </button>
            {track.source === 'local' && (
              <StarRating
                rating={track.rating}
                size={10}
                label={track.title}
                bare={!revealed && !track.rating}
                onChange={(value) => void setRating(track.id, value).catch(() => {})}
                className={`shrink-0 ml-1 ${track.rating ? '' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'}`}
              />
            )}
            {track.source === 'subsonic' && (
              <span className="text-[9px] px-1.5 py-0.2 rounded font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 shrink-0">
                Navidrome
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Album */}
      <div className="songs-album truncate text-zinc-400 text-xs min-w-0">
        <button
          onClick={(e) => {
            e.stopPropagation();
            openAlbum(track.album);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          className="truncate max-w-full hover:text-white hover:underline text-left"
          title={`Mở album ${track.album}`}
        >
          {track.album}
        </button>
      </div>

      {/* Audio Quality & Technical Specs */}
      <div
        onClick={(e) => {
          e.stopPropagation();
          onInspect(track);
        }}
        className="songs-quality flex items-center gap-2 cursor-pointer group/specCol truncate"
        title={formatAudioSummary(track) || 'Bấm để xem chi tiết thông số'}
      >
        <span
          className={`text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-full border shrink-0 transition-transform group-hover/specCol:scale-105 ${quality.colorClass}`}
        >
          {quality.badge}
        </span>
        <div className="min-w-0 text-[11px] font-mono text-zinc-400 group-hover/specCol:text-zinc-200 transition-colors truncate">
          <span>
            {track.format || 'AUD'}
            {track.sampleRate ? ` • ${formatSampleRate(track.sampleRate)}` : ''}
            {track.size ? ` • ${formatFileSize(track.size)}` : ''}
          </span>
        </div>
      </div>

      {/* Duration */}
      <div className="songs-duration text-right font-mono text-zinc-400 text-xs">
        {formatTime(track.duration)}
      </div>

      {/* Actions: Inspect Specs, Edit Tag, Favorite */}
      <div className="songs-actions flex items-center justify-center gap-1.5">
        <button
          onClick={(e) => {
            e.stopPropagation();
            onInspect(track);
          }}
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 text-zinc-500 hover:text-white transition-opacity"
          title="Xem thông số kỹ thuật âm thanh"
          aria-label={`Xem thông số âm thanh: ${track.title}`}
        >
          {revealed ? <Info size={14} /> : ICON_SPACE}
        </button>

        <button
          onClick={(e) => {
            e.stopPropagation();
            onEdit(track);
          }}
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 text-zinc-500 hover:text-white transition-opacity"
          title="Chỉnh sửa thông tin thẻ ID3"
          aria-label={`Chỉnh sửa thông tin: ${track.title}`}
        >
          {revealed ? <Edit3 size={14} /> : ICON_SPACE}
        </button>

        <button
          onClick={(e) => {
            e.stopPropagation();
            if (!track.isFavorite) pop(e.currentTarget.firstElementChild);
            void toggleFavorite(track.id).catch(() => {});
          }}
          className={`transition-colors p-1 ${
            track.isFavorite
              ? 'text-rose-500'
              : 'text-zinc-600 hover:text-zinc-400 opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
          }`}
          title={track.isFavorite ? 'Bỏ yêu thích' : 'Yêu thích'}
          aria-label={track.isFavorite ? `Bỏ yêu thích ${track.title}` : `Yêu thích ${track.title}`}
        >
          {revealed || track.isFavorite ? <Heart size={14} className={track.isFavorite ? 'fill-current' : ''} /> : ICON_SPACE}
        </button>

        <button
          onClick={(e) => {
            e.stopPropagation();
            void removeTrackWithUndo(track.id)
              .then((undo) => offerUndo('Đã xóa khỏi thư viện', `"${trackDisplayTitle(track)}" – tệp nhạc trên máy không bị xóa.`, undo))
              .catch(() => {});
          }}
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 text-zinc-500 hover:text-rose-400 transition-opacity"
          title="Xóa bài hát khỏi thư viện"
          aria-label={`Xóa ${track.title} khỏi thư viện`}
        >
          {revealed ? <Trash2 size={14} /> : ICON_SPACE}
        </button>
      </div>
    </div>
  );
});
SongRow.displayName = 'SongRow';

export const SongsView: React.FC = () => {
  const tracks = useLibraryStore((s) => s.tracks);
  const searchQuery = useLibraryStore((s) => s.searchQuery);
  const searchScope = useLibraryStore((s) => s.searchScope);
  const selectedGenre = useLibraryStore((s) => s.selectedGenre);
  const importFiles = useLibraryStore((s) => s.importFiles);
  const importResult = useLibraryStore((s) => s.importResult);
  const clearImportResult = useLibraryStore((s) => s.clearImportResult);

  const currentTrack = useQueueStore((s) => s.currentTrack);
  const setQueue = useQueueStore((s) => s.setQueue);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playTrack = usePlayerStore((s) => s.playTrack);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const [inspectingTrack, setInspectingTrack] = useState<Track | null>(null);
  const [isCleanerOpen, setIsCleanerOpen] = useState(false);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const rowsRef = useRef<HTMLDivElement>(null);
  const pendingLetterRef = useRef<string | null>(null);
  const [sortMode, setSortMode] = useState<'default' | 'title'>(() => {
    try { return localStorage.getItem('vt-songs-sort') === 'title' ? 'title' : 'default'; } catch { return 'default'; }
  });
  const changeSortMode = (mode: 'default' | 'title') => {
    setSortMode(mode);
    try { localStorage.setItem('vt-songs-sort', mode); } catch { /* ignore */ }
  };

  const searchRows = useMemo(() => searchIndex.update(tracks), [tracks]);
  const trackById = trackMap(tracks);
  const deferredQuery = useDeferredValue(searchQuery);
  const matchedRows = useMemo(() => {
    const parsed = parseQuery(deferredQuery);
    if (!parsed.tokens.length && !selectedGenre) return searchRows;
    // "All" searches every field at once; otherwise only the chosen one (fields: title, artist, album, genre).
    const field = SEARCH_FIELD[searchScope];
    return searchRows.filter((row) =>
      (!parsed.tokens.length || matchesQuery(field === undefined ? row.key : scopedKey(row, field), parsed))
      && (!selectedGenre || row.fields[3] === selectedGenre));
  }, [searchRows, deferredQuery, selectedGenre, searchScope]);

  const filteredRows = useMemo(() => sortMode !== 'title' ? matchedRows
    : sortRows(matchedRows), [matchedRows, sortMode]);
  const filteredTracks = useMemo(() => filteredRows.map((row) => trackById.get(row.id)!), [filteredRows, trackById]);
  const visibleRange = useVirtualRange(scrollContainerRef, rowsRef, filteredRows.length, 68, 8, true, filteredRows);

  // First row index of every letter (only meaningful when sorted by title).
  const letterIndex = useMemo(() => {
    const map = new Map<string, number>();
    if (sortMode !== 'title') return map;
    filteredRows.forEach((row, i) => {
      const letter = row.bucket;
      if (!map.has(letter)) map.set(letter, i);
    });
    return map;
  }, [filteredRows, sortMode]);

  const currentLetter = sortMode === 'title' && filteredRows[visibleRange.start]
    ? filteredRows[visibleRange.start].bucket
    : null;

  const scrollToIndex = (index: number) => {
    const scroller = scrollContainerRef.current;
    const rows = rowsRef.current;
    if (!scroller || !rows) return;
    const rowsTop = rows.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTo({ top: Math.max(0, rowsTop + index * 68 - 8) });
  };

  const jumpToLetter = (letter: string) => {
    if (sortMode !== 'title') {
      pendingLetterRef.current = letter;
      changeSortMode('title');
      return;
    }
    const index = letterIndex.get(letter);
    if (index !== undefined) scrollToIndex(index);
  };

  useEffect(() => {
    const letter = pendingLetterRef.current;
    if (!letter || sortMode !== 'title') return;
    pendingLetterRef.current = null;
    const index = letterIndex.get(letter);
    if (index !== undefined) scrollToIndex(index);
  }, [sortMode, letterIndex]);

  const handlePlaySong = async (track: Track, index: number) => {
    if (currentTrack?.id === track.id) {
      await togglePlay();
    } else {
      setQueue(filteredTracks, index);
      await playTrack(track);
    }
  };

  // Rows keep one stable callback, which always runs the latest handler.
  const latestPlay = useRef(handlePlaySong);
  useEffect(() => { latestPlay.current = handlePlaySong; });
  const playRow = useCallback((track: Track, index: number) => { void latestPlay.current(track, index); }, []);

  const handlePickFolder = async () => {
    if (window.electronAPI?.selectMusicFolder) {
      await pickAndScanMusicFolder(importFiles).catch(console.warn);
    } else {
      folderInputRef.current?.click();
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const droppedFiles = await getFilesFromDataTransfer(e.dataTransfer);
    if (droppedFiles.length > 0) {
      await importFiles(droppedFiles).catch(console.warn);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  return (
    <div className="relative flex-1 min-h-0 h-full flex flex-col">
    <div
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      ref={scrollContainerRef}
      className="flex-1 flex flex-col h-full overflow-y-auto pl-8 pr-10 py-6 select-none"
    >
      {/* Hidden fallback folder input */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkit directory
        webkitdirectory=""
        directory=""
        className="hidden"
        onChange={async (e) => {
          if (e.target.files && e.target.files.length > 0) {
            await importFiles(Array.from(e.target.files)).catch(console.warn);
            e.target.value = '';
          }
        }}
      />

      {/* View Title & Stats */}
      <div className="flex items-end justify-between mb-6 pb-4 border-b border-white/5">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-white">
            Bài hát
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            {filteredTracks.length} bài hát trong thư viện
          </p>
          {importResult && (
            <div className="flex items-center gap-2 text-[11px] mt-2" role="status">
              <span className={importResult.failed ? 'text-amber-300' : 'text-emerald-300'}>
                Đã thêm {importResult.added}, cập nhật {importResult.updated}
                {importResult.failed ? `, lỗi ${importResult.failed}` : ', không có lỗi'}.
                {importResult.errors.length > 0 ? ` ${importResult.errors.join(' · ')}` : ''}
                {importResult.failed > importResult.errors.length ? ' · Các lỗi còn lại chưa hiển thị.' : ''}
              </span>
              <button
                onClick={clearImportResult}
                className="text-zinc-500 hover:text-white"
                aria-label="Đóng kết quả nhập tệp"
              >
                ×
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handlePickFolder}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/5 hover:border-white/10 text-zinc-300 hover:text-white text-xs font-semibold transition-all shadow-sm"
            title="Thêm thư mục nhạc (Tự động quét toàn bộ thư mục con)"
          >
            <FolderPlus size={14} className="text-rose-400" />
            <span>Thêm thư mục</span>
          </button>

          {tracks.length > 1 && (
            <button
              onClick={() => setIsCleanerOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-zinc-900 hover:bg-zinc-800 border border-white/5 hover:border-white/10 text-zinc-300 hover:text-white text-xs font-semibold transition-all shadow-sm"
              title="Quét và dọn dẹp các bài hát bị trùng lặp"
            >
              <Copy size={13} className="text-indigo-400" />
              <span>Dọn trùng lặp</span>
            </button>
          )}

          {tracks.length > 1 && (
            <button
              onClick={() => changeSortMode(sortMode === 'title' ? 'default' : 'title')}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-semibold transition-all shadow-sm ${
                sortMode === 'title'
                  ? 'bg-rose-500/20 border-rose-500/30 text-rose-300'
                  : 'bg-zinc-900 hover:bg-zinc-800 border-white/5 hover:border-white/10 text-zinc-300 hover:text-white'
              }`}
              title="Sắp xếp theo tên bài hát A → Z"
              aria-pressed={sortMode === 'title'}
            >
              <ArrowDownAZ size={14} />
              <span>A → Z</span>
            </button>
          )}

          {filteredTracks.length > 0 && (
            <button
              onClick={() => handlePlaySong(filteredTracks[0], 0)}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-gradient-to-r from-rose-500 to-indigo-500 hover:brightness-110 active:scale-95 text-white font-semibold text-xs shadow-lg shadow-rose-500/20 transition-all"
            >
              <Play size={16} className="fill-current" />
              <span>Phát tất cả</span>
            </button>
          )}
        </div>
      </div>

      {/* Empty State / Drag & Drop Hero */}
      {tracks.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-12 border-2 border-dashed border-white/10 rounded-3xl bg-zinc-900/20 my-auto text-center">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-rose-500/20 to-indigo-500/20 border border-white/10 flex items-center justify-center text-rose-400 mb-4 shadow-xl">
            <UploadCloud size={32} />
          </div>
          <h3 className="text-lg font-bold text-white mb-1">
            Chưa có bài hát nào trong thư viện
          </h3>
          <p className="text-xs text-zinc-400 max-w-sm mb-6 leading-relaxed">
            Kéo thả các tệp hoặc thư mục âm thanh (quét cả thư mục con) kèm tệp lời <code className="text-rose-400 font-mono">.lrc</code> vào đây để phát.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <label className="cursor-pointer px-5 py-2.5 rounded-full bg-white text-zinc-950 font-semibold text-xs hover:bg-zinc-200 transition-all shadow-md">
              Chọn tệp nhạc
              <input
                type="file"
                multiple
                accept="audio/*,.mp3,.flac,.wav,.m4a,.aac,.ogg,.oga,.opus,.wma,.alac,.aiff,.aif,.ape,.mp4,.webm,.lrc,.txt"
                className="hidden"
                onChange={async (e) => {
                  if (e.target.files) {
                    await importFiles(Array.from(e.target.files)).catch(console.warn);
                  }
                }}
              />
            </label>

            <button
              onClick={handlePickFolder}
              className="flex items-center gap-2 px-5 py-2.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 font-semibold text-xs transition-all shadow-md"
            >
              <FolderPlus size={15} />
              <span>Thêm thư mục (Quét thư mục con)</span>
            </button>
          </div>
        </div>
      ) : filteredTracks.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-zinc-500 my-auto">
          <p className="text-sm">Không tìm thấy bài hát nào khớp với từ khóa</p>
        </div>
      ) : (
        /* Song Table */
        <div className="songs-table w-full">
          {/* Table Header */}
          <div className="songs-row songs-header grid grid-cols-[40px_minmax(180px,2fr)_minmax(110px,1fr)_minmax(160px,1.4fr)_75px_105px] gap-4 px-4 py-2.5 text-[11px] font-semibold text-zinc-500 uppercase tracking-wider border-b border-white/5 mb-1">
            <span className="text-center">#</span>
            <span>Tiêu đề</span>
            <span className="songs-album">Album</span>
            <span className="songs-quality">Chất lượng & Thông số</span>
            <span className="songs-duration text-right">
              <Clock size={13} className="inline-block" />
            </span>
            <span className="songs-actions text-center">Thao tác</span>
          </div>

          {/* Table Body */}
          <div ref={rowsRef} className="songs-rows relative" style={{ height: `${filteredTracks.length * 68}px` }}>
            {filteredTracks.slice(visibleRange.start, visibleRange.end).map((track, offset) => {
              const idx = visibleRange.start + offset;
              const isCurrent = currentTrack?.id === track.id;
              return (
                <SongRow
                  key={track.id}
                  track={track}
                  index={idx}
                  isCurrent={isCurrent}
                  isPlaying={isCurrent && isPlaying}
                  onPlay={playRow}
                  onInspect={setInspectingTrack}
                  onEdit={setEditingTrack}
                />
              );
            })}
          </div>
        </div>
      )}

      <Suspense fallback={<LoadingFallback label="Đang tải công cụ thư viện…" />}>
        {editingTrack && (
          <TagEditorModal track={editingTrack} isOpen onClose={() => setEditingTrack(null)} />
        )}
        {inspectingTrack && (
          <LazyAudioSpecsModal track={inspectingTrack} isOpen onClose={() => setInspectingTrack(null)} />
        )}
        {isCleanerOpen && <DuplicateCleanerModal isOpen onClose={() => setIsCleanerOpen(false)} />}
      </Suspense>
    </div>

    {filteredTracks.length > 0 && (
      <nav
        aria-label="Chỉ mục chữ cái"
        className="absolute right-1.5 top-24 bottom-4 w-5 flex flex-col items-center justify-between select-none z-10"
      >
        {ALPHABET.map((letter) => {
          const available = sortMode !== 'title' || letterIndex.has(letter);
          const active = currentLetter === letter;
          return (
            <button
              key={letter}
              type="button"
              disabled={!available}
              onClick={() => jumpToLetter(letter)}
              title={`Nhảy tới "${letter}"`}
              className={`flex-1 min-h-0 w-5 text-[10px] leading-none font-semibold rounded transition-colors ${
                active
                  ? 'text-rose-400 bg-rose-500/15'
                  : available
                    ? 'text-zinc-400 hover:text-white hover:bg-white/10'
                    : 'text-zinc-700 cursor-default'
              }`}
            >
              {letter}
            </button>
          );
        })}
      </nav>
    )}
    </div>
  );
};
