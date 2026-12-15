import React, { useState, useEffect } from 'react';
import { beginLoading, runLoading } from '../../stores/useLoadingTasks';
import {
  X,
  FileEdit,
  Sparkles,
  Upload,
  Check,
  Music,
  Loader2,
  Calendar,
  Disc,
  User,
  Hash,
  Tag,
  Search,
} from 'lucide-react';
import { findTrackInfo, lengthMatches, type MetadataCandidate } from '../../services/metadataLookup';
import type { Track } from '../../types';
import { CoverArtService, type CoverCandidate } from '../../services/coverArtService';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useQueueStore } from '../../stores/useQueueStore';
import { CoverStore } from '../../services/coverStore';
import { useTrackCoverUrl } from '../../utils/trackMedia';

interface TagEditorModalProps {
  track: Track | null;
  isOpen: boolean;
  onClose: () => void;
}

export const TagEditorModal: React.FC<TagEditorModalProps> = ({ track, isOpen, onClose }) => {
  const updateTrackMetadata = useLibraryStore((s) => s.updateTrackMetadata);

  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [genre, setGenre] = useState('');
  const [year, setYear] = useState<number | ''>('');
  const [trackNumber, setTrackNumber] = useState<number | ''>('');
  // null = cover unchanged; '' = removed; otherwise a remote or data URL picked here.
  const [coverOverride, setCoverOverride] = useState<string | null>(null);
  const currentCoverUrl = useTrackCoverUrl(isOpen ? track : null, 144);
  const coverUrl = coverOverride ?? currentCoverUrl;
  const setCoverUrl = (url: string) => setCoverOverride(url);

  const [isSearchingCover, setIsSearchingCover] = useState(false);
  const [candidates, setCandidates] = useState<CoverCandidate[]>([]);
  const [isSaved, setIsSaved] = useState(false);
  const [isFindingInfo, setIsFindingInfo] = useState(false);
  const [infoResults, setInfoResults] = useState<MetadataCandidate[]>([]);
  const [infoNote, setInfoNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (track) {
      setTitle(track.title || '');
      setArtist(track.artist || '');
      setAlbum(track.album || '');
      setGenre(track.genre || '');
      setYear(track.year || '');
      setTrackNumber(track.trackNumber || '');
      setCoverOverride(null);
      setCandidates([]);
      setIsSaved(false);
      setSaveError('');
      setInfoResults([]);
      setInfoNote('');
    }
  }, [track]);

  if (!isOpen || !track) return null;

  const handleSearchHdCover = async () => {
    if (!title && !artist) return;
    const done = beginLoading('Đang tìm ảnh bìa…');
    setIsSearchingCover(true);
    setCandidates([]);
    try {
      const results = await CoverArtService.searchCoverArt(artist, title);
      setCandidates(results);
    } finally {
      setIsSearchingCover(false);
      done();
    }
  };

  const handleFindInfo = async () => {
    const done = beginLoading('Đang tìm thông tin bài hát…');
    setIsFindingInfo(true);
    setInfoNote('');
    setInfoResults([]);
    try {
      const { candidates: found, failed } = await findTrackInfo({ title, artist, album, duration: track.duration });
      setInfoResults(found);
      const notes = [];
      if (found.length === 0) notes.push('Không tìm thấy kết quả nào.');
      if (failed.length) notes.push(`Không kết nối được: ${failed.join(', ')}.`);
      if (!window.electronAPI?.searchDeezerTracks) notes.push('Deezer chỉ có trên bản desktop.');
      setInfoNote(notes.join(' '));
    } finally {
      setIsFindingInfo(false);
      done();
    }
  };

  /** Fill the fields a result knows; the others keep what is typed. */
  const applyInfo = (result: MetadataCandidate) => {
    setTitle(result.title);
    if (result.artist) setArtist(result.artist);
    if (result.album) setAlbum(result.album);
    if (result.year) setYear(result.year);
    if (result.trackNumber) setTrackNumber(result.trackNumber);
    if (result.genre) setGenre(result.genre);
    if (result.cover) setCoverUrl(result.cover);
    setIsSaved(false);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const dataUrl = await runLoading('Đang đọc tệp ảnh bìa…', () => CoverArtService.fileToDataUrl(file));
      setCoverUrl(dataUrl);
    }
  };

  const handleSave = async () => {
    const done = beginLoading('Đang lưu thông tin bài hát…');
    setIsSaving(true);
    setSaveError('');
    try {
      await saveTrack();
    } catch {
      setSaveError('Không thể lưu thông tin bài hát. Hãy thử lại.');
    } finally {
      setIsSaving(false);
      done();
    }
  };

  const saveTrack = async () => {
    let coverUpdates: Partial<Track> = {};
    if (coverOverride === '') {
      coverUpdates = { coverUrl: '', coverId: undefined };
    } else if (coverOverride?.startsWith('data:')) {
      // Store uploaded images in CoverStore instead of inside the track record.
      const coverId = await CoverStore.saveDataUrl(coverOverride);
      coverUpdates = coverId ? { coverUrl: '', coverId } : { coverUrl: coverOverride };
    } else if (coverOverride) {
      coverUpdates = { coverUrl: coverOverride };
    }
    const updates: Partial<Track> = {
      title: title.trim() || track.title,
      artist: artist.trim() || track.artist,
      album: album.trim() || track.album,
      genre: genre.trim() || undefined,
      year: year === '' ? undefined : Number(year),
      trackNumber: trackNumber === '' ? undefined : Number(trackNumber),
      ...coverUpdates,
    };

    await updateTrackMetadata(track.id, updates);

    // Apply to the queue as it is *now* (it may have changed while the dialog was
    // open), including the unshuffled order, keeping each entry's queueEntryId.
    const applyTo = (entry: Track): Track => (entry.id === track.id ? { ...entry, ...updates } : entry);
    const queueState = useQueueStore.getState();
    useQueueStore.setState({
      queue: queueState.queue.map(applyTo),
      originalQueue: queueState.originalQueue.map(applyTo),
      currentTrack: queueState.currentTrack ? applyTo(queueState.currentTrack) : null,
    });

    setIsSaved(true);
    setTimeout(() => {
      setIsSaved(false);
      onClose();
    }, 600);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Chỉnh sửa thông tin bài hát" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none">
      <div className="w-full max-w-2xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl p-6 flex flex-col max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-white/5 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-gradient-to-tr from-rose-500 to-indigo-500 text-white shadow-lg shadow-rose-500/20">
              <FileEdit size={18} />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">Chỉnh sửa thông tin bài hát (ID3 Tag Editor)</h3>
              <p className="text-xs text-zinc-400">Thay đổi tiêu đề, ca sĩ, album và tải ảnh bìa chất lượng cao HD 1000x1000</p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <div className="py-4 space-y-5">
          {/* Cover Art Section */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-4 rounded-2xl bg-zinc-900/40 border border-white/5">
            {/* Current Cover Art Preview */}
            <div className="relative w-24 h-24 rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shadow-md shrink-0 group">
              {coverUrl ? (
                <img src={coverUrl} alt="Cover Preview" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-zinc-800 text-zinc-600">
                  <Music size={28} />
                </div>
              )}
            </div>

            {/* Cover Action Buttons */}
            <div className="space-y-2 flex-1">
              <h5 className="text-xs font-bold text-white">Ảnh bìa bài hát (Album Artwork)</h5>
              <p className="text-[11px] text-zinc-400">
                Tìm ảnh bìa chính hãng độ phân giải cao 1000x1000 hoặc chọn file ảnh từ máy tính.
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSearchHdCover}
                  disabled={isSearchingCover}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-indigo-500 text-white text-xs font-semibold shadow-md shadow-rose-500/20 hover:scale-105 active:scale-95 transition-all disabled:opacity-50"
                >
                  {isSearchingCover ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Sparkles size={13} />
                  )}
                  <span>Tìm ảnh bìa HD tự động</span>
                </button>

                <label className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium cursor-pointer transition-colors">
                  <Upload size={13} />
                  <span>Tải ảnh từ máy</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>

                {coverUrl && (
                  <button
                    type="button"
                    onClick={() => setCoverUrl('')}
                    className="px-2.5 py-1.5 rounded-xl text-zinc-400 hover:text-rose-400 text-xs transition-colors"
                  >
                    Xóa ảnh
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* HD Candidates Gallery */}
          {candidates.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-zinc-900/60 border border-rose-500/20 space-y-2">
              <div className="text-[11px] font-bold text-rose-400 uppercase tracking-wider flex items-center justify-between">
                <span>Kết quả tìm kiếm ảnh bìa HD (Apple Music / iTunes):</span>
                <span className="text-[10px] text-zinc-500 lowercase">Bấm vào ảnh để áp dụng</span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {candidates.map((cand, idx) => (
                  <div
                    key={idx}
                    onClick={() => {
                      setCoverUrl(cand.coverUrl);
                      if (cand.collectionName && !album) setAlbum(cand.collectionName);
                      if (cand.releaseYear && !year) setYear(cand.releaseYear);
                    }}
                    className={`group relative rounded-xl overflow-hidden aspect-square border-2 cursor-pointer transition-all hover:scale-105 ${
                      coverUrl === cand.coverUrl
                        ? 'border-rose-500 shadow-md shadow-rose-500/30'
                        : 'border-white/10 hover:border-white/30'
                    }`}
                  >
                    <img src={cand.coverUrl} alt="HD Candidate" className="w-full h-full object-cover" />
                    {coverUrl === cand.coverUrl && (
                      <div className="absolute inset-0 bg-rose-500/30 flex items-center justify-center text-white">
                        <Check size={18} className="drop-shadow" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Find info online (iTunes, Deezer, MusicBrainz) */}
          <div className="p-3.5 rounded-2xl bg-zinc-900/40 border border-white/5 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h5 className="text-xs font-bold text-white">Tìm thông tin bài hát online</h5>
                <p className="text-[11px] text-zinc-400">
                  Gửi tên bài, ca sĩ, album đang nhập tới iTunes, Deezer và MusicBrainz. Chọn một kết quả để điền; chỉ lưu khi bấm Lưu.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleFindInfo()}
                disabled={isFindingInfo || !title.trim()}
                className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold disabled:opacity-50"
              >
                {isFindingInfo ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                <span>Tìm thông tin</span>
              </button>
            </div>
            {infoNote && <div className="text-[11px] text-amber-300">{infoNote}</div>}
            {infoResults.length > 0 && (
              <div className="max-h-56 overflow-y-auto divide-y divide-white/5 rounded-xl border border-white/5">
                {infoResults.map((result, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => applyInfo(result)}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left hover:bg-white/5"
                  >
                    {result.cover ? (
                      <img src={result.cover} alt="" loading="lazy" className="w-9 h-9 rounded-md object-cover shrink-0 bg-zinc-800"
                        onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />
                    ) : (
                      <div className="w-9 h-9 rounded-md bg-zinc-800 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-white truncate">{result.title} <span className="text-zinc-400">· {result.artist}</span></div>
                      <div className="text-[10px] text-zinc-500 truncate">
                        {[result.album, result.year, result.trackNumber ? `bài ${result.trackNumber}` : '', result.genre].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[10px] text-zinc-400">{result.source}</div>
                      {result.duration ? (
                        <div className={`text-[10px] font-mono ${lengthMatches(result, track.duration) ? 'text-emerald-400' : 'text-zinc-500'}`}>
                          {Math.floor(result.duration / 60)}:{String(Math.round(result.duration % 60)).padStart(2, '0')}
                        </div>
                      ) : null}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Form Fields Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Title */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <Music size={13} className="text-rose-400" />
                <span>Tên bài hát (Title) *</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Nhập tên bài hát..."
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-900/80 border border-white/10 text-white text-xs focus:outline-none focus:border-rose-500 transition-colors"
              />
            </div>

            {/* Artist */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <User size={13} className="text-indigo-400" />
                <span>Nghệ sĩ / Ca sĩ (Artist) *</span>
              </label>
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="Nhập tên nghệ sĩ..."
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-900/80 border border-white/10 text-white text-xs focus:outline-none focus:border-indigo-500 transition-colors"
              />
            </div>

            {/* Album */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <Disc size={13} className="text-pink-400" />
                <span>Tên Album</span>
              </label>
              <input
                type="text"
                value={album}
                onChange={(e) => setAlbum(e.target.value)}
                placeholder="Nhập tên album..."
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-900/80 border border-white/10 text-white text-xs focus:outline-none focus:border-pink-500 transition-colors"
              />
            </div>

            {/* Genre */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <Tag size={13} className="text-emerald-400" />
                <span>Thể loại (Genre)</span>
              </label>
              <input
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="Pop, Rock, Ballad, Acoustic..."
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-900/80 border border-white/10 text-white text-xs focus:outline-none focus:border-emerald-500 transition-colors"
              />
            </div>

            {/* Year */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <Calendar size={13} className="text-amber-400" />
                <span>Năm phát hành (Year)</span>
              </label>
              <input
                type="number"
                value={year}
                onChange={(e) => setYear(e.target.value ? Number(e.target.value) : '')}
                placeholder="VD: 2024"
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-900/80 border border-white/10 text-white text-xs focus:outline-none focus:border-amber-500 transition-colors"
              />
            </div>

            {/* Track Number */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                <Hash size={13} className="text-blue-400" />
                <span>Số thứ tự bài (Track #)</span>
              </label>
              <input
                type="number"
                value={trackNumber}
                onChange={(e) => setTrackNumber(e.target.value ? Number(e.target.value) : '')}
                placeholder="VD: 1, 2, 3..."
                className="w-full px-3.5 py-2 rounded-xl bg-zinc-900/80 border border-white/10 text-white text-xs focus:outline-none focus:border-blue-500 transition-colors"
              />
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between pt-4 border-t border-white/5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            Hủy bỏ
          </button>

          {saveError && <span role="alert" className="text-sm text-rose-300">{saveError}</span>}
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaved || isSaving}
            className={`flex items-center gap-1.5 px-6 py-2 rounded-xl text-xs font-semibold transition-all ${
              isSaved
                ? 'bg-emerald-500 text-white font-bold'
                : 'bg-white text-zinc-950 hover:bg-zinc-200'
            }`}
          >
            {isSaved ? <Check size={14} /> : null}
            <span>{isSaved ? 'Đã lưu thành công!' : isSaving ? 'Đang lưu…' : 'Lưu thông tin'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
