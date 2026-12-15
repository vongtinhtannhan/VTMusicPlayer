import { useEffect, useMemo, useRef, useState } from 'react';
import { FileAudio, FolderOpen, FolderPlus, Loader2, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import type { MusicFolderScan, Track } from '../../types';
import { importScannedMusic, isMusicPathInside, musicParentFolder, normalizeMusicPath } from '../../utils/fileScanner';
import { ConfirmDeleteModal } from '../modals/ConfirmDeleteModal';

const FILES_PER_PAGE = 50;
const AUDIO_ACCEPT = 'audio/*,.mp3,.flac,.wav,.m4a,.aac,.ogg,.oga,.opus,.wma,.alac,.aiff,.aif,.ape,.mp4,.webm';
const BUTTON = 'inline-flex items-center justify-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/15 disabled:opacity-40 disabled:cursor-not-allowed';

interface FolderRow {
  path: string;
  registered: boolean;
  tracks: Track[];
}

type Removal = { folder: FolderRow } | { track: Track };
type Notice = { text: string; warning?: boolean };
type ScanResult = { added: number; updated: number; removed: number; unchanged: number; failed: number; errors: string[] };

function scanNotice(result: ScanResult): Notice {
  const counts = `Thêm ${result.added}, cập nhật ${result.updated}, tự gỡ ${result.removed} bài thiếu tệp gốc.`;
  const skipped = result.unchanged ? ` Bỏ qua ${result.unchanged} bài không đổi.` : '';
  const problems = result.failed ? ` ${result.failed} lỗi. ${result.errors.slice(0, 4).join(' · ')}` : '';
  return { text: counts + skipped + problems, warning: result.failed > 0 };
}

function accumulateScan(total: ScanResult, result: ScanResult) {
  total.added += result.added;
  total.updated += result.updated;
  total.removed += result.removed;
  total.unchanged += result.unchanged;
  total.failed += result.failed;
  total.errors.push(...result.errors.slice(0, Math.max(0, 4 - total.errors.length)));
}

export function LibraryManagerView({ hidden }: { hidden: boolean }) {
  const tracks = useLibraryStore((state) => state.tracks);
  const progress = useLibraryStore((state) => state.importProgress);
  const isImporting = useLibraryStore((state) => state.isLoadingFiles);
  const [registeredFolders, setRegisteredFolders] = useState<string[]>([]);
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceId = useRef<string | null>(null);
  const operationInProgress = useRef(false);
  const api = window.electronAPI;
  const busy = Boolean(pending) || isImporting;

  useEffect(() => {
    if (hidden || !api?.listMusicFolders) return;
    let active = true;
    void api.listMusicFolders().then((folders) => {
      if (active) setRegisteredFolders(folders);
    }).catch(() => {
      if (active) setNotice({ text: 'Không đọc được danh sách thư mục đã lưu.', warning: true });
    });
    return () => { active = false; };
  }, [api, hidden]);

  const localTracks = useMemo(() => hidden ? [] : tracks.filter((track) => track.source === 'local'), [hidden, tracks]);
  const folders = useMemo(() => {
    const rows = new Map<string, FolderRow>(registeredFolders.map((path) => [
      normalizeMusicPath(path), { path, registered: true, tracks: [] },
    ]));
    for (const track of localTracks) {
      if (!track.path) continue;
      const parent = musicParentFolder(track.path);
      if (!parent) continue;
      const registered = registeredFolders.find((folder) => isMusicPathInside(folder, track.path!));
      const key = normalizeMusicPath(registered || parent);
      let row = rows.get(key);
      if (!row) {
        row = { path: parent, registered: false, tracks: [] };
        rows.set(key, row);
      }
      row.tracks.push(track);
    }
    return [...rows.values()].sort((a, b) => Number(b.registered) - Number(a.registered) || a.path.localeCompare(b.path));
  }, [localTracks, registeredFolders]);
  const activeFolder = folders.find((folder) => folder.path === folderFilter);
  const visibleTracks = useMemo(() => {
    const search = query.trim().toLocaleLowerCase('vi');
    return (activeFolder?.tracks || localTracks).filter((track) =>
      [track.title, track.artist, track.fileName, track.path].some((value) => value?.toLocaleLowerCase('vi').includes(search))
    );
  }, [activeFolder, localTracks, query]);
  const totalPages = Math.max(1, Math.ceil(visibleTracks.length / FILES_PER_PAGE));
  const currentPage = Math.min(page, totalPages - 1);

  async function run(label: string, action: () => Promise<Notice | null>) {
    if (operationInProgress.current || useLibraryStore.getState().isLoadingFiles) return;
    operationInProgress.current = true;
    setPending(label);
    setNotice(null);
    try {
      setNotice(await action());
    } catch (error) {
      console.warn('[Library Manager]', error);
      setNotice({ text: 'Không hoàn tất thao tác. Hãy kiểm tra quyền truy cập thư mục hoặc dung lượng lưu trữ rồi thử lại.', warning: true });
    } finally {
      operationInProgress.current = false;
      setPending(null);
    }
  }

  async function importScan(scan: MusicFolderScan): Promise<ScanResult> {
    const library = useLibraryStore.getState();
    const missingPaths = new Set(scan.missingPaths.map(normalizeMusicPath));
    const missingIds = library.tracks.filter((track) =>
      track.source === 'local' && track.path && missingPaths.has(normalizeMusicPath(track.path))
    ).map((track) => track.id);
    if (missingIds.length) await library.removeTracks(missingIds);

    library.clearImportResult();
    const { unchanged } = await importScannedMusic(scan, (files, batch) =>
      library.importFiles(files, batch, { refreshMetadata: true }), library.tracks);
    const result = useLibraryStore.getState().importResult;
    return {
      added: result?.added ?? 0,
      updated: result?.updated ?? 0,
      removed: missingIds.length,
      unchanged,
      failed: (result?.failed ?? 0) + scan.errors.length,
      errors: [...scan.errors.map((path) => `Không đọc được ${path}`), ...(result?.errors ?? [])],
    };
  }

  async function refreshKnownFiles(folder?: string): Promise<ScanResult> {
    const scan = await api?.scanKnownLibraryFiles?.(folder);
    if (!scan) throw new Error('Không đọc được các đường dẫn đã lưu trong thư viện.');
    try {
      return await importScan(scan);
    } finally {
      if (scan.token) await api?.closeKnownLibraryScan?.(scan.token);
    }
  }

  function addFolder() {
    void run('Đang chọn và quét thư mục…', async () => {
      try {
        const scan = await api?.selectMusicFolder?.();
        return scan ? scanNotice(await importScan(scan)) : null;
      } finally {
        if (api?.listMusicFolders) setRegisteredFolders(await api.listMusicFolders());
      }
    });
  }

  function updateLibrary() {
    void run('Đang chuẩn bị quét thư viện…', async () => {
      if (!api?.listMusicFolders || !api.rescanMusicFolder || !api.scanKnownLibraryFiles) return null;
      const saved = await api.listMusicFolders();
      setRegisteredFolders(saved);
      const currentTracks = useLibraryStore.getState().tracks;
      const knownPaths = currentTracks.flatMap((track) =>
        track.source === 'local' && track.path ? [track.path] : []);
      const pathless = currentTracks.filter((track) => track.source === 'local' && !track.path).length;
      if (!saved.length && !knownPaths.length && !pathless) return { text: 'Thư viện chưa có nguồn nhạc để quét.' };
      const total: ScanResult = { added: 0, updated: 0, removed: 0, unchanged: 0, failed: 0, errors: [] };
      for (const [index, folder] of saved.entries()) {
        setPending(`Đang quét thư mục ${index + 1}/${saved.length}…`);
        try {
          const scan = await api.rescanMusicFolder(folder, knownPaths.filter((path) => isMusicPathInside(folder, path)));
          if (!scan) throw new Error('Thư mục không còn được đăng ký.');
          accumulateScan(total, await importScan(scan));
        } catch (error) {
          console.warn('[Library Manager] Folder update failed:', folder, error);
          total.failed++;
          total.errors.push(`Không quét được ${folder}`);
        }
      }
      if (knownPaths.some((path) => !saved.some((folder) => isMusicPathInside(folder, path)))) {
        setPending('Đang quét thư mục của các tệp đã nhập riêng…');
        try {
          accumulateScan(total, await refreshKnownFiles());
        } catch (error) {
          console.warn('[Library Manager] Existing files scan failed:', error);
          total.failed++;
          total.errors.push('Không kiểm tra được các tệp đã nhập riêng.');
        }
      }
      const result = scanNotice(total);
      if (pathless) result.text += ` Giữ ${pathless} bài chỉ có bản sao trong thư viện.`;
      return result;
    });
  }

  function refreshFolder(folder: FolderRow) {
    void run('Đang quét lại thư mục…', async () => {
      if (!folder.registered) return scanNotice(await refreshKnownFiles(folder.path));
      const knownPaths = folder.tracks.flatMap((track) => track.path ? [track.path] : []);
      const scan = await api?.rescanMusicFolder?.(folder.path, knownPaths);
      return scan ? scanNotice(await importScan(scan)) : { text: 'Thư mục này chưa được đăng ký. Hãy chọn lại thư mục.', warning: true };
    });
  }

  function importSelection(files: File[], trackId?: string) {
    if (!files.length) return;
    void run(trackId ? 'Đang cập nhật tệp…' : 'Đang thêm tệp…', async () => {
      const library = useLibraryStore.getState();
      library.clearImportResult();
      const imported = await library.importFiles(files, undefined, trackId ? { replaceTrackId: trackId } : undefined);
      const result = useLibraryStore.getState().importResult;
      if (!imported.length || result?.failed) {
        const counts = imported.length ? `Đã thêm ${result?.added ?? 0} tệp, cập nhật ${result?.updated ?? 0} tệp. ` : '';
        return { text: counts + (result?.errors.join(' · ') || 'Hãy chọn tệp nhạc có định dạng được hỗ trợ.'), warning: true };
      }
      return { text: trackId
        ? 'Đã cập nhật tệp và giữ các mục trong danh sách phát.'
        : `Đã thêm ${result?.added ?? 0} tệp, cập nhật ${result?.updated ?? 0} tệp.` };
    });
  }

  function confirmRemoval(target: Removal) {
    void run('Đang gỡ khỏi thư viện…', async () => {
      const library = useLibraryStore.getState();
      if ('track' in target) {
        await library.removeTrack(target.track.id);
        return { text: 'Đã gỡ tệp khỏi thư viện.' };
      }
      const { folder } = target;
      if (folder.registered) {
        if (!(await api?.forgetMusicFolder?.(folder.path))) throw new Error('Không thể gỡ thư mục đã lưu.');
        setRegisteredFolders((current) => current.filter((path) => path !== folder.path));
      }
      const ids = library.tracks.filter((track) => track.source === 'local' && track.path && (
        folder.registered
          ? isMusicPathInside(folder.path, track.path)
          : normalizeMusicPath(musicParentFolder(track.path)) === normalizeMusicPath(folder.path)
      )).map((track) => track.id);
      await library.removeTracks(ids);
      if (folderFilter === folder.path) setFolderFilter(null);
      return { text: `Đã gỡ thư mục và ${ids.length} bài khỏi thư viện.` };
    });
  }

  return (
    <section hidden={hidden} className="min-h-0 flex-1 overflow-y-auto px-5 py-6 text-zinc-100 sm:px-8">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white">Quản lý thư viện</h2>
          <p className="mt-1 text-sm text-zinc-400">Quản lý thư mục nhạc và các tệp cục bộ đã nhập.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {api?.scanKnownLibraryFiles && <button className={`${BUTTON} bg-indigo-500/25 hover:bg-indigo-500/35`} disabled={busy} onClick={updateLibrary}>
            <RefreshCw size={15} /> Cập nhật thư viện
          </button>}
          <button className={BUTTON} disabled={busy} onClick={() => addInput.current?.click()}><Plus size={15} /> Thêm tệp</button>
          {api?.selectMusicFolder && <button className={BUTTON} disabled={busy} onClick={() => addFolder()}><FolderPlus size={15} /> Thêm thư mục</button>}
        </div>
      </header>

      <input hidden ref={addInput} type="file" accept={AUDIO_ACCEPT} multiple onChange={(event) => {
        const files = Array.from(event.currentTarget.files || []);
        event.currentTarget.value = '';
        importSelection(files);
      }} />
      <input hidden ref={replaceInput} type="file" accept={AUDIO_ACCEPT} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        const trackId = replaceId.current;
        event.currentTarget.value = '';
        replaceId.current = null;
        if (file && trackId) importSelection([file], trackId);
      }} />

      {(pending || progress) && <div className="mb-4 space-y-2 rounded-lg bg-indigo-500/10 p-3 text-sm text-indigo-200">
        <p role="status" className="flex items-center gap-2">
          <Loader2 size={15} className="shrink-0 animate-spin" aria-hidden="true" />
          {progress
            ? `Đang nhập nhạc · ${progress.current}/${progress.total} tệp`
            : pending}
        </p>
        {pending && progress && <p className="text-xs text-indigo-200/75">{pending}</p>}
        {progress && <progress
          aria-label="Tiến trình nhập nhạc"
          className="block h-2 w-full accent-indigo-400"
          max={progress.total}
          value={progress.current}
        />}
      </div>}
      {notice && <p role="status" className={`mb-4 break-words rounded-lg p-3 text-sm ${notice.warning ? 'bg-amber-500/10 text-amber-200' : 'bg-emerald-500/10 text-emerald-200'}`}>
        {notice.text}
      </p>}

      <div className="mb-7">
        <h3 className="mb-2 text-sm font-semibold text-white">Thư mục nhạc · {folders.length}</h3>
        <p className="mb-3 text-xs text-zinc-400">Cập nhật thư viện tìm bài mới trong các thư mục đang hiển thị. App giữ các bài nếu không truy cập được nguồn gốc.</p>
        <ul className="max-h-64 divide-y divide-white/5 overflow-y-auto rounded-xl border border-white/10">
          {folders.length === 0 && <li className="p-4 text-sm text-zinc-400">
            {api?.selectMusicFolder ? 'Chưa có thư mục nhạc. Chọn Thêm thư mục để bắt đầu.' : 'Quản lý thư mục có trong ứng dụng Windows.'}
          </li>}
          {folders.map((folder) => (
            <li key={folder.path} className="flex flex-wrap items-center gap-2 px-3 py-2">
              <button
                className="flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1 text-left hover:bg-white/5"
                aria-pressed={activeFolder?.path === folder.path}
                onClick={() => { setFolderFilter(folder.path); setPage(0); }}
              >
                <FolderOpen size={17} className="shrink-0 text-indigo-300" />
                <span className="min-w-0">
                  <span className="block truncate text-sm text-zinc-200" title={folder.path}>{folder.path}</span>
                  <span className="block text-xs text-zinc-400">{folder.tracks.length} tệp{folder.registered ? ' · Gồm thư mục con' : ' · Quét trong thư mục này'}</span>
                </span>
              </button>
              {api?.selectMusicFolder && <button className={BUTTON} disabled={busy} onClick={() => refreshFolder(folder)} aria-label={`Cập nhật thư mục ${folder.path}`}>
                <RefreshCw size={14} /> Quét lại
              </button>}
              <button className={BUTTON} disabled={busy} onClick={() => setRemoval({ folder })} aria-label={`Gỡ thư mục ${folder.path}`}><Trash2 size={14} /> Gỡ</button>
            </li>
          ))}
        </ul>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-white">Tệp nhạc · {visibleTracks.length}</h3>
          {activeFolder && <button className="mt-1 text-xs text-indigo-300 hover:underline" onClick={() => { setFolderFilter(null); setPage(0); }}>Hiện tệp từ mọi thư mục</button>}
        </div>
        <label className="flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2">
          <Search size={14} className="text-zinc-400" />
          <input className="bg-transparent text-sm outline-none" aria-label="Tìm tệp nhạc" placeholder="Tìm tệp nhạc" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} />
        </label>
      </div>
      <ul className="divide-y divide-white/5 rounded-xl border border-white/10">
        {visibleTracks.length === 0 && <li className="p-4 text-sm text-zinc-400">Không có tệp nhạc để hiển thị.</li>}
        {visibleTracks.slice(currentPage * FILES_PER_PAGE, (currentPage + 1) * FILES_PER_PAGE).map((track) => (
          <li key={track.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <FileAudio size={16} className="shrink-0 text-zinc-400" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-zinc-200">{track.title}</p>
              <p className="truncate text-xs text-zinc-400" title={track.path}>{track.path || track.fileName || track.artist}</p>
            </div>
            <button className={BUTTON} disabled={busy} aria-label={`Cập nhật tệp ${track.title}`} title="Chọn lại tệp gốc hoặc chọn tệp thay thế" onClick={() => {
              replaceId.current = track.id;
              replaceInput.current?.click();
            }}><RefreshCw size={14} /> Cập nhật</button>
            <button className={BUTTON} disabled={busy} aria-label={`Gỡ tệp ${track.title}`} onClick={() => setRemoval({ track })}><Trash2 size={14} /> Gỡ</button>
          </li>
        ))}
      </ul>
      {totalPages > 1 && <div className="mt-3 flex items-center justify-end gap-3 text-xs text-zinc-300">
        <button className={BUTTON} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Trang trước</button>
        <span>Trang {currentPage + 1}/{totalPages}</span>
        <button className={BUTTON} disabled={currentPage + 1 >= totalPages} onClick={() => setPage(currentPage + 1)}>Trang sau</button>
      </div>}

      {!hidden && removal && <ConfirmDeleteModal
        isOpen
        itemName={'folder' in removal ? removal.folder.path : removal.track.title}
        itemType={'folder' in removal ? 'thư mục' : 'tệp'}
        itemCount={'folder' in removal ? removal.folder.tracks.length : undefined}
        onConfirm={() => confirmRemoval(removal)}
        onClose={() => setRemoval(null)}
      />}
    </section>
  );
}
