import { useLibraryStore } from '../../stores/useLibraryStore';
import { useLoadingTasks } from '../../stores/useLoadingTasks';
import { useLyricsStore } from '../../stores/useLyricsStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { usePodcastStore } from '../../stores/usePodcastStore';
import { useSubsonicStore } from '../../stores/useSubsonicStore';
import { LoadingStatus } from '../ui/LoadingStatus';

export function LoadingActivity() {
  const openingAudio = usePlayerStore((state) => state.isLoading);
  const buffering = usePlayerStore((state) => state.isBuffering);
  const importing = useLibraryStore((state) => state.isLoadingFiles);
  const importProgress = useLibraryStore((state) => state.importProgress);
  const lyrics = useLyricsStore((state) => state.isLoading);
  const translating = useLyricsStore((state) => state.isTranslating);
  const podcast = usePodcastStore((state) => state.isLoading);
  const connecting = useSubsonicStore((state) => state.isConnecting);
  const syncing = useSubsonicStore((state) => state.isSyncing);
  const syncProgress = useSubsonicStore((state) => state.syncProgress);
  const tasks = useLoadingTasks((state) => state.tasks);

  if (!(openingAudio || buffering || importing || lyrics || translating || podcast || connecting || syncing || tasks.size)) {
    return null;
  }

  return (
    <aside aria-label="Tiến trình đang chạy" className="pointer-events-none absolute right-3 top-11 z-[110] w-max max-w-[calc(100%-1.5rem)] space-y-2 rounded-xl border border-white/10 bg-zinc-950/95 px-3 py-2 text-xs text-zinc-100 shadow-lg">
      {(openingAudio || buffering) && <LoadingStatus label={openingAudio ? 'Đang mở nguồn phát…' : 'Đang tải thêm âm thanh…'} />}
      {importing && <LoadingStatus label="Đang nhập nhạc…" progress={importProgress ?? undefined} />}
      {lyrics && <LoadingStatus label="Đang tải lời bài hát…" />}
      {translating && <LoadingStatus label="Đang dịch lời bài hát…" />}
      {podcast && <LoadingStatus label="Đang tải kênh podcast…" />}
      {connecting && <LoadingStatus label="Đang kết nối Subsonic…" />}
      {syncing && <LoadingStatus label={syncProgress?.step || 'Đang đồng bộ Subsonic…'}
        progress={syncProgress ? { current: syncProgress.percent, total: 100 } : undefined} />}
      {[...tasks].map(([id, task]) => <LoadingStatus key={id} {...task} />)}
    </aside>
  );
}
