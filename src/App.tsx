import { Presence } from './components/ui/Presence';
import { ToastHost } from './components/ui/ToastHost';
import { TextPromptHost } from './components/modals/TextPromptHost';
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { PlayerBar } from './components/layout/PlayerBar';
import { SongsView, warmSongIndex } from './components/views/SongsView';
import { LibraryManagerView } from './components/views/LibraryManagerView';
import { FloatingLyricBar } from './components/views/FloatingLyricBar';
import { LoadingActivity } from './components/layout/LoadingActivity';
import { LoadingFallback } from './components/ui/LoadingStatus';

import { beginLoading } from './stores/useLoadingTasks';
import { canPrefetch } from './utils/prefetchPolicy';
import { isForeignChord } from './utils/shortcuts';

// Load on demand; warm only the control the user points at or focuses.
const lazyNamed = <K extends string>(load: () => Promise<Record<K, React.ComponentType<any>>>, name: K) => {
  let pending: ReturnType<typeof load> | undefined;
  const preload = () => pending ??= load().catch((error) => { pending = undefined; throw error; });
  const component = lazy(() => preload().then((module) => ({ default: module[name] })));
  return Object.assign(component, { preload });
};
const HomeView = lazyNamed(() => import('./components/views/HomeView'), 'HomeView');
const AlbumsView = lazyNamed(() => import('./components/views/AlbumsView'), 'AlbumsView');
const ArtistsView = lazyNamed(() => import('./components/views/ArtistsView'), 'ArtistsView');
const PlaylistsView = lazyNamed(() => import('./components/views/PlaylistsView'), 'PlaylistsView');
const SubsonicView = lazyNamed(() => import('./components/views/SubsonicView'), 'SubsonicView');
const RadioView = lazyNamed(() => import('./components/views/RadioView'), 'RadioView');
const PodcastsView = lazyNamed(() => import('./components/views/PodcastsView'), 'PodcastsView');
const LyricsView = lazyNamed(() => import('./components/views/LyricsView'), 'LyricsView');
const NowPlayingView = lazyNamed(() => import('./components/views/NowPlayingView'), 'NowPlayingView');
const MiniPlayerView = lazyNamed(() => import('./components/views/MiniPlayerView'), 'MiniPlayerView');
const AmbientVisualizerView = lazyNamed(() => import('./components/views/AmbientVisualizerView'), 'AmbientVisualizerView');
const QueueDrawer = lazyNamed(() => import('./components/modals/QueueDrawer'), 'QueueDrawer');
const SettingsModal = lazyNamed(() => import('./components/modals/SettingsModal'), 'SettingsModal');
const EqualizerModal = lazyNamed(() => import('./components/modals/EqualizerModal'), 'EqualizerModal');
const SleepTimerModal = lazyNamed(() => import('./components/modals/SleepTimerModal'), 'SleepTimerModal');
const StatsModal = lazyNamed(() => import('./components/modals/StatsModal'), 'StatsModal');
const WebRemoteModal = lazyNamed(() => import('./components/modals/WebRemoteModal'), 'WebRemoteModal');
const ShortcutsModal = lazyNamed(() => import('./components/modals/ShortcutsModal'), 'ShortcutsModal');

const PREFETCH: Record<string, { preload: () => Promise<unknown> }> = {
  home: HomeView, albums: AlbumsView, artists: ArtistsView, playlists: PlaylistsView,
  lyrics: LyricsView, nowPlaying: NowPlayingView, queue: QueueDrawer, equalizer: EqualizerModal, settings: SettingsModal,
  mini: MiniPlayerView, visualizer: AmbientVisualizerView, sleep: SleepTimerModal, stats: StatsModal,
  shortcuts: ShortcutsModal, remote: WebRemoteModal, radio: RadioView, podcasts: PodcastsView, subsonic: SubsonicView,
};

function prefetchOnIntent(event: React.SyntheticEvent): void {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!canPrefetch(document.visibilityState === 'visible', connection)) return;
  const key = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-preload]')?.dataset.preload : undefined;
  if (key && PREFETCH[key]) void PREFETCH[key].preload().catch(() => undefined);
}

import { flushLibrary, useLibraryStore } from './stores/useLibraryStore';
import { useNowPlayingStore } from './stores/useNowPlayingStore';
import { useSubsonicStore } from './stores/useSubsonicStore';
import { usePlayerStore } from './stores/usePlayerStore';
import { useQueueStore } from './stores/useQueueStore';
import { useLyricsStore } from './stores/useLyricsStore';
import { useEqualizerStore } from './stores/useEqualizerStore';
import { usePodcastStore } from './stores/usePodcastStore';
import { useFloatingLyricStore } from './stores/useFloatingLyricStore';
import { useAudioEffectsStore } from './stores/useAudioEffectsStore';
import { usePeqStore } from './stores/usePeqStore';
import { flushStats, useStatsStore } from './stores/useStatsStore';
import { restoreSession, flushSession } from './services/sessionPersistence';
import { readPrefs, usePrefsStore } from './stores/usePrefsStore';
import { monitorAudioOutputs, refreshAudioOutputs } from './stores/useAudioOutputStore';
import { lineProgress } from './services/lyrics/parsers';
import type { Track } from './types';

/** Window title; matches <title> in index.html. */
const APP_TITLE = 'VT Music Player';

const DesktopLyricFrameSync: React.FC = () => {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentTrack = useQueueStore((s) => s.currentTrack);
  const lyricsData = useLyricsStore((s) => s.lyricsData);
  const activeLineIndex = useLyricsStore((s) => s.activeLineIndex);
  const lyricOffset = useLyricsStore((s) => s.lyricOffset);
  const isTranslationEnabled = useLyricsStore((s) => s.isTranslationEnabled);

  useEffect(() => {
    if (!window.electronAPI?.syncDesktopLyric) return;
    const lines = lyricsData?.parsedLines || [];
    const currentLine = activeLineIndex >= 0 && activeLineIndex < lines.length ? lines[activeLineIndex] : null;
    const nextLine = activeLineIndex + 1 < lines.length ? lines[activeLineIndex + 1] : null;
    // Follows word timing when the lyrics have it, else sweeps over the line.
    const progress = currentLine ? lineProgress(currentLine, currentTime + lyricOffset) : 0;

    window.electronAPI.syncDesktopLyric({
      trackTitle: currentTrack?.title || '',
      artist: currentTrack?.artist || '',
      currentLine: currentLine?.text || '',
      nextLine: nextLine?.text || '',
      translation: (isTranslationEnabled && currentLine?.translation) || '',
      progress,
      isPlaying,
    });
  }, [currentTime, activeLineIndex, lyricsData, currentTrack, isPlaying, isTranslationEnabled, lyricOffset]);

  return null;
};

const DesktopLyricSync: React.FC = () => {
  const isOpen = useFloatingLyricStore((s) => s.isExternalWindowOpen);
  return isOpen ? <DesktopLyricFrameSync /> : null;
};

/** Loads the lyrics of the playing track, in the full window and in the mini player alike. */
function followTrackLyrics(): () => void {
  let loaded: string | undefined;
  const sync = (track: Track | null) => {
    // Only what the lookup uses: metadata enrichment of the playing track must not start it again.
    const key = track ? JSON.stringify([track.id, track.title, track.artist, track.album, track.duration,
      track.localLrcText, track.path, track.source, track.isLiveStream]) : '';
    if (key === loaded) return;
    loaded = key;
    const { fetchLyricsForTrack, clearLyrics } = useLyricsStore.getState();
    if (track && !track.isLiveStream && track.source !== 'podcast') void fetchLyricsForTrack(track);
    else clearLyrics();
  };
  sync(useQueueStore.getState().currentTrack);
  return useQueueStore.subscribe((state) => sync(state.currentTrack));
}

/** CSS holds the ambient motion still while another window is in front. */
function markWindowActivity(): () => void {
  const mark = () => { document.documentElement.dataset.window = document.hasFocus() ? 'active' : 'inactive'; };
  window.addEventListener('focus', mark);
  window.addEventListener('blur', mark);
  return () => {
    window.removeEventListener('focus', mark);
    window.removeEventListener('blur', mark);
  };
}

export const App: React.FC = () => {
  useEffect(followTrackLyrics, []);
  useEffect(markWindowActivity, []);
  useEffect(monitorAudioOutputs, []);
  // The output label shows which device is playing; re-read it shortly after playback starts.
  useEffect(() => usePlayerStore.subscribe((state, previous) => {
    if (state.isPlaying && !previous.isPlaying) window.setTimeout(refreshAudioOutputs, 800);
  }), []);
  useEffect(() => usePlayerStore.subscribe((state, previous) => {
    if (state.currentTime !== previous.currentTime && !useQueueStore.getState().currentTrack?.isLiveStream) {
      useLyricsStore.getState().updateActiveLine(state.currentTime);
    }
  }), []);
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isEqualizerOpen, setIsEqualizerOpen] = useState(false);
  const [isSleepTimerOpen, setIsSleepTimerOpen] = useState(false);
  const [isVisualizerOpen, setIsVisualizerOpen] = useState(false);
  const [isStatsOpen, setIsStatsOpen] = useState(false);
  const [isRemoteOpen, setIsRemoteOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);

  const activeTab = useLibraryStore((s) => s.activeTab);
  const setActiveTab = useLibraryStore((s) => s.setActiveTab);
  const initLibrary = useLibraryStore((s) => s.initLibrary);
  const librarySaveError = useLibraryStore((s) => s.saveError);
  const initSubsonic = useSubsonicStore((s) => s.initSubsonic);
  const initEqualizer = useEqualizerStore((s) => s.initEqualizer);
  const initPodcasts = usePodcastStore((s) => s.initPodcasts);
  const initFloatingLyric = useFloatingLyricStore((s) => s.initFloatingLyricSettings);
  const initAudioEffects = useAudioEffectsStore((s) => s.initAudioEffects);
  const initPeq = usePeqStore((s) => s.initPeq);
  const initStats = useStatsStore((s) => s.initStats);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playNext = usePlayerStore((s) => s.playNext);
  const playPrevious = usePlayerStore((s) => s.playPrevious);
  const seek = usePlayerStore((s) => s.seek);
  const nudgeVolume = usePlayerStore((s) => s.nudgeVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  const isMiniPlayer = usePlayerStore((s) => s.isMiniPlayer);
  const miniTrackTitle = useQueueStore((s) => s.currentTrack?.title?.trim() || '');

  // In mini player mode the window title bar shows the song instead of the app name.
  useEffect(() => {
    document.title = isMiniPlayer && miniTrackTitle ? miniTrackTitle : APP_TITLE;
  }, [isMiniPlayer, miniTrackTitle]);
  const toggleMiniPlayer = usePlayerStore((s) => s.toggleMiniPlayer);
  const toggleLyricsView = useLyricsStore((s) => s.toggleLyricsView);
  const isNowPlayingOpen = useNowPlayingStore((s) => s.isOpen);
  const isPlayerPlaying = usePlayerStore((s) => s.isPlaying);
  const effects = usePrefsStore((s) => s.effects);

  // CSS reads the level from <html data-fx>; the Visualizer reads it too.
  useEffect(() => {
    document.documentElement.dataset.fx = effects;
  }, [effects]);
  const isLyricsOpen = useLyricsStore((s) => s.isLyricsOpen);
  const dominantColor = usePlayerStore((s) => s.dominantColor);

  // Closing the window while music plays hands over to the mini player (main process asks for it).
  const miniOnClose = usePrefsStore((s) => s.miniOnClose);
  useEffect(() => { void window.electronAPI?.setMiniOnClose?.(miniOnClose); }, [miniOnClose]);
  useEffect(() => window.electronAPI?.onEnterMiniPlayer?.(() => toggleMiniPlayer(true)), [toggleMiniPlayer]);

  // Initialize storage on app launch
  useEffect(() => {
    const done = beginLoading('Đang mở thư viện và cài đặt…');
    void Promise.allSettled([
      initLibrary(), initSubsonic(), initEqualizer(), initPodcasts(), initFloatingLyric(),
      initAudioEffects(), initPeq(), initStats(), useLyricsStore.getState().initLyricsSettings(),
    ]).then(() => restoreSession()).finally(done).then(() => {
      warmSongIndex();
      // Quietly look for new podcast episodes once the app is usable.
      if (readPrefs().podcastAutoRefresh) void usePodcastStore.getState().refreshAllChannels(true);
    });
    return done;
  }, [
    initLibrary,
    initSubsonic,
    initEqualizer,
    initPodcasts,
    initFloatingLyric,
    initAudioEffects,
    initPeq,
    initStats,
  ]);

  useEffect(() => window.electronAPI?.onPrepareQuit?.(async () => {
    usePlayerStore.getState().pause();
    await Promise.all([flushLibrary(), flushStats(), flushSession()]);
  }), []);

  // Listen to Global System Hotkeys from Electron background
  useEffect(() => {
    if (window.electronAPI?.onGlobalShortcut) {
      return window.electronAPI.onGlobalShortcut((action: string) => {
        if (action === 'play-pause') togglePlay();
        if (action === 'next') playNext();
        if (action === 'prev') playPrevious();
        if (action === 'next-mini') toggleMiniPlayer(true);
        if (action === 'volume-up') nudgeVolume(0.05);
        if (action === 'volume-down') nudgeVolume(-0.05);
        if (action === 'toggle-mute') toggleMute();
      });
    }
  }, [togglePlay, playNext, playPrevious, toggleMiniPlayer, nudgeVolume, toggleMute]);

  // Listen for desktop lyric status changes
  useEffect(() => {
    if (window.electronAPI?.onDesktopLyricStatus) {
      const unsub = window.electronAPI.onDesktopLyricStatus((isOpen: boolean) => {
        useFloatingLyricStore.getState().setExternalWindowOpen(isOpen);
      });
      return unsub;
    }
  }, []);

  // Global In-app Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('[role="dialog"][aria-modal="true"]') && e.code !== 'Escape') return;
      if (e.code === 'Space' && target.closest('button, a, [role="button"], select')) return;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      ) {
        if (e.code === 'Escape') {
          target.blur();
        }
        return;
      }
      if (isForeignChord(e)) return;

      switch (e.code) {
        case 'Space':
          e.preventDefault();
          togglePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (e.ctrlKey) {
            playPrevious();
          } else {
            seek(Math.max(0, usePlayerStore.getState().currentTime - (e.shiftKey ? 15 : 5)));
          }
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (e.ctrlKey) {
            playNext();
          } else {
            seek(usePlayerStore.getState().currentTime + (e.shiftKey ? 15 : 5));
          }
          break;
        case 'KeyJ':
          e.preventDefault();
          playPrevious();
          break;
        case 'KeyK':
          e.preventDefault();
          playNext();
          break;
        case 'ArrowUp':
          e.preventDefault();
          nudgeVolume(0.05);
          break;
        case 'ArrowDown':
          e.preventDefault();
          nudgeVolume(-0.05);
          break;
        case 'KeyM':
          e.preventDefault();
          toggleMute();
          break;
        case 'KeyL':
          e.preventDefault();
          toggleLyricsView();
          break;
        case 'KeyV':
          e.preventDefault();
          setIsVisualizerOpen((prev) => !prev);
          break;
        case 'KeyE':
          e.preventDefault();
          setIsEqualizerOpen((prev) => !prev);
          break;
        case 'KeyS':
          e.preventDefault();
          setIsSleepTimerOpen((prev) => !prev);
          break;
        case 'KeyQ':
          e.preventDefault();
          setIsQueueOpen((prev) => !prev);
          break;
        case 'KeyN':
          e.preventDefault();
          toggleMiniPlayer();
          break;
        case 'F1':
          e.preventDefault();
          setIsShortcutsOpen((prev) => !prev);
          break;
        case 'Slash':
          e.preventDefault();
          if (e.shiftKey) {
            setIsShortcutsOpen((prev) => !prev);
          } else {
            const searchInput = document.querySelector('header input[type="text"]') as HTMLInputElement | null;
            if (searchInput) searchInput.focus();
          }
          break;
        case 'Digit1':
          e.preventDefault();
          setActiveTab('songs');
          break;
        case 'Digit2':
          e.preventDefault();
          setActiveTab('albums');
          break;
        case 'Digit3':
          e.preventDefault();
          setActiveTab('artists');
          break;
        case 'Digit4':
          e.preventDefault();
          setActiveTab('playlists');
          break;
        case 'Digit5':
          e.preventDefault();
          setActiveTab('radio');
          break;
        case 'Digit6':
          e.preventDefault();
          setActiveTab('podcasts');
          break;
        case 'Digit7':
          e.preventDefault();
          setActiveTab('subsonic');
          break;
        case 'Escape':
          e.preventDefault();
          setIsShortcutsOpen(false);
          setIsVisualizerOpen(false);
          setIsEqualizerOpen(false);
          setIsSleepTimerOpen(false);
          setIsQueueOpen(false);
          setIsSettingsOpen(false);
          setIsStatsOpen(false);
          setIsRemoteOpen(false);
          if (isLyricsOpen) toggleLyricsView();
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    togglePlay,
    playNext,
    playPrevious,
    seek,
    nudgeVolume,
    toggleMute,
    toggleLyricsView,
    toggleMiniPlayer,
    setActiveTab,
    isLyricsOpen,
  ]);

  useEffect(() => {
    let activeDialog: HTMLElement | null = null;
    let previousFocus: HTMLElement | null = null;
    let activeTrap: ((event: KeyboardEvent) => void) | null = null;

    const syncDialogFocus = () => {
      const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'))
        .filter((dialog) => dialog.getClientRects().length > 0 && !dialog.closest('[inert]'))
        .sort((a, b) => {
          const zA = Number.parseInt(getComputedStyle(a).zIndex, 10) || 0;
          const zB = Number.parseInt(getComputedStyle(b).zIndex, 10) || 0;
          return zA - zB;
        });
      const nextDialog = dialogs[dialogs.length - 1] || null;
      if (nextDialog === activeDialog) return;

      if (activeDialog && activeTrap) activeDialog.removeEventListener('keydown', activeTrap);
      if (activeDialog && previousFocus?.isConnected) previousFocus.focus();
      activeDialog = nextDialog;
      previousFocus = null;
      activeTrap = null;
      if (!activeDialog) return;

      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const dialog = activeDialog;
      const getFocusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      )).filter((element) => element.getClientRects().length > 0);
      const focusable = getFocusable();
      if (!dialog.contains(document.activeElement)) (focusable[0] || dialog).focus({ preventScroll: true });

      activeTrap = (event: KeyboardEvent) => {
        if (event.key !== 'Tab') return;
        const currentFocusable = getFocusable();
        if (currentFocusable.length === 0) {
          event.preventDefault();
          dialog.focus({ preventScroll: true });
          return;
        }
        const first = currentFocusable[0];
        const last = currentFocusable[currentFocusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
      };
      dialog.addEventListener('keydown', activeTrap);
    };

    // Only react to mutations that add or remove a modal dialog, at most once
    // per frame; list virtualization and lyrics re-render the DOM constantly.
    const dialogSelector = '[role="dialog"][aria-modal="true"]';
    const touchesDialog = (node: Node) => node instanceof Element &&
      (node.matches(dialogSelector) || node.querySelector(dialogSelector) !== null);
    let frame = 0;
    const observer = new MutationObserver((records) => {
      if (frame) return;
      // 'inert' is how a dialog that is playing its exit animation gives the focus back.
      const relevant = records.some((record) => record.type === 'attributes' ||
        Array.prototype.some.call(record.addedNodes, touchesDialog) ||
        Array.prototype.some.call(record.removedNodes, touchesDialog));
      if (!relevant) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        syncDialogFocus();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['inert'] });
    syncDialogFocus();
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      if (activeDialog && activeTrap) activeDialog.removeEventListener('keydown', activeTrap);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  // Mini Player Mode: shrink whole window interface
  if (isMiniPlayer) {
    return (
      <div
        className="h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100 font-sans relative"
        onPointerOver={prefetchOnIntent} onFocusCapture={prefetchOnIntent}
        style={{
          // Dynamic theme variable
          // @ts-expect-error custom CSS variable
          '--dynamic-accent': dominantColor,
        }}
      >
        <DesktopLyricSync />
        <LoadingActivity />
        <Suspense fallback={<LoadingFallback label="Đang mở trình phát thu nhỏ…" />}>
          <MiniPlayerView onOpenEqualizer={() => setIsEqualizerOpen(true)} />
        </Suspense>
        <FloatingLyricBar />
        <Suspense fallback={<LoadingFallback label="Đang mở bộ chỉnh âm…" />}>
          <Presence open={isEqualizerOpen}><EqualizerModal isOpen onClose={() => setIsEqualizerOpen(false)} /></Presence>
        </Suspense>
        <TextPromptHost />
        <ToastHost compact />
      </div>
    );
  }

  return (
    <div
      data-idle={!isPlayerPlaying || isNowPlayingOpen || isLyricsOpen || isVisualizerOpen ? 'true' : 'false'}
      className="flex h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100 font-sans relative"
      onPointerOver={prefetchOnIntent} onFocusCapture={prefetchOnIntent}
      style={{
        // Dynamic theme variable
        // @ts-expect-error custom CSS variable
        '--dynamic-accent': dominantColor,
      }}
    >
      <DesktopLyricSync />
      <LoadingActivity />
      {/* Dynamic Ambient Aurora Background Glow */}
      <div
        className="absolute inset-0 pointer-events-none z-0 opacity-20 vt-aurora vt-color-follow"
        style={{
          ['--vt-c' as string]: dominantColor || '#f43f5e',
          background: `
            radial-gradient(ellipse 65% 45% at 85% 10%, var(--vt-c) 0%, transparent 70%),
            radial-gradient(ellipse 55% 40% at 15% 90%, var(--vt-c) 0%, transparent 65%)
          `,
        }}
      />
      <div aria-hidden className="vt-vignette absolute inset-0 pointer-events-none z-0" />
      <div aria-hidden className="vt-grain absolute inset-0 pointer-events-none z-[1]" />
      {/* Sidebar Navigation */}
      <Sidebar
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenStats={() => setIsStatsOpen(true)}
        onOpenRemote={() => setIsRemoteOpen(true)}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-full relative">
        <Header onOpenShortcuts={() => setIsShortcutsOpen(true)} />
        {librarySaveError && (
          <div role="alert" className="relative z-10 flex items-center justify-between gap-3 bg-rose-950 px-4 py-2 text-sm text-rose-100">
            <span>{librarySaveError}</span>
            <button className="shrink-0 underline" onClick={() => void flushLibrary().catch(() => {})}>
              Thử lưu lại
            </button>
          </div>
        )}

        <main className="flex-1 overflow-hidden flex flex-col bg-gradient-to-b from-zinc-900/30 to-zinc-950/60 relative">
          <LibraryManagerView hidden={activeTab !== 'library'} />
          {/* LibraryManagerView stays mounted (keeps its state); every other page re-runs the entrance on tab change. */}
          {activeTab !== 'library' && (
          <div key={activeTab} className="vt-view-in flex min-h-0 flex-1 flex-col overflow-hidden">
          {activeTab === 'songs' && <SongsView />}
          <Suspense fallback={<LoadingFallback label="Đang tải nội dung…" inline />}>
            {activeTab === 'home' && <HomeView />}
            {activeTab === 'albums' && <AlbumsView />}
            {activeTab === 'artists' && <ArtistsView />}
            {activeTab === 'playlists' && <PlaylistsView />}
            {activeTab === 'radio' && <RadioView />}
            {activeTab === 'podcasts' && <PodcastsView />}
            {activeTab === 'subsonic' && <SubsonicView />}
          </Suspense>
          </div>
          )}
        </main>

        {/* Bottom Dock Player */}
        <PlayerBar
          onToggleQueue={() => setIsQueueOpen(!isQueueOpen)}
          isQueueOpen={isQueueOpen}
          onOpenEqualizer={() => setIsEqualizerOpen(true)}
          onOpenSleepTimer={() => setIsSleepTimerOpen(true)}
          onOpenVisualizer={() => setIsVisualizerOpen(true)}
          onOpenRemote={() => setIsRemoteOpen(true)}
        />
      </div>

      {/* Dialogs and overlays are mounted only while open (plus their exit animation), so their code loads on demand. */}
      <Suspense fallback={<LoadingFallback label={isQueueOpen ? 'Đang mở hàng chờ…' : 'Đang mở bảng điều khiển…'} />}>
        <Presence open={isQueueOpen}><QueueDrawer isOpen onClose={() => setIsQueueOpen(false)} /></Presence>

        {/* Now Playing: record + lyrics / queue */}
        {isNowPlayingOpen && <NowPlayingView />}

        {/* Apple Music Style Synced Lyrics Overlay */}
        {isLyricsOpen && <LyricsView />}

        <Presence open={isVisualizerOpen}><AmbientVisualizerView isOpen onClose={() => setIsVisualizerOpen(false)} /></Presence>
        <Presence open={isEqualizerOpen}><EqualizerModal isOpen onClose={() => setIsEqualizerOpen(false)} /></Presence>
        <Presence open={isSleepTimerOpen}><SleepTimerModal isOpen onClose={() => setIsSleepTimerOpen(false)} /></Presence>
        <Presence open={isStatsOpen}><StatsModal isOpen onClose={() => setIsStatsOpen(false)} /></Presence>
        <Presence open={isRemoteOpen}><WebRemoteModal isOpen onClose={() => setIsRemoteOpen(false)} /></Presence>
        <Presence open={isSettingsOpen}><SettingsModal isOpen onClose={() => setIsSettingsOpen(false)} /></Presence>
        <Presence open={isShortcutsOpen}><ShortcutsModal isOpen onClose={() => setIsShortcutsOpen(false)} /></Presence>
      </Suspense>

      {/* Floating In-App Lyric Bar (Draggable, Opacity, Pinned) */}
      <FloatingLyricBar />

      {/* Notifications (e.g. a track that could not be played), top-right, close after 10 s */}
      <ToastHost />
      <TextPromptHost />
    </div>
  );
};

export default App;
