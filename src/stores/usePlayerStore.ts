import { create } from 'zustand';
import type { RepeatMode, Track } from '../types';
import { audioEngine } from '../services/audioEngine';
import { MediaSessionService } from '../services/mediaSessionService';
import { ColorExtractor } from '../services/colorExtractor';
import { ScrobbleService } from '../services/scrobbleService';
import { MetadataService } from '../services/metadataService';
import { AudioStorage } from '../services/audioStorage';
import { useQueueStore } from './useQueueStore';
import { useStatsStore } from './useStatsStore';
import { usePodcastStore } from './usePodcastStore';
import { useAudioOutputStore } from './useAudioOutputStore';
import { useLibraryStore } from './useLibraryStore';
import { CoverStore } from '../services/coverStore';
import { hasTrackCover, resolveTrackCoverUrl } from '../utils/trackMedia';
import { decideCrossfade } from '../utils/crossfade';
import { pickRelatedTrack } from '../services/autoplay';
import { usePrefsStore } from './usePrefsStore';
import { LoudnessService, type LoudnessGain } from '../services/loudnessService';
import { useAudioEffectsStore } from './useAudioEffectsStore';
import { useToastStore } from './useToastStore';

/** What the levelling stage does to the playing track, for the UI. */
export type LoudnessInfo =
  | { state: 'off' }
  | { state: 'exclusive' }
  | { state: 'provisional'; gainDb: number; analyzing: boolean }
  | ({ state: 'applied' } & LoudnessGain);

interface PlayerState {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  repeatMode: RepeatMode;
  isLoading: boolean;
  isBuffering: boolean;
  playbackError: string | null;

  // Advanced features
  isMiniPlayer: boolean;
  crossfadeSeconds: number;
  playbackRate: number; // 0.5 to 2.0
  preservesPitch: boolean;
  dominantColor: string; // RGB string for dynamic theming
  sleepTimerRemaining: number | null;
  sleepTimerTargetMinutes: number | null;
  /** Sleep timer set to "end of this track": pause when the playing track finishes. */
  sleepAtTrackEnd: boolean;
  loudnessInfo: LoudnessInfo;
  /** Lặp đoạn A–B trong bài đang phát (giây); null = chưa đặt. */
  abLoop: { a: number | null; b: number | null };

  // Actions
  playTrack: (track: Track, autoplay?: boolean, startAt?: number) => Promise<void>;
  togglePlay: () => Promise<void>;
  pause: () => void;
  stopAndClear: () => void;
  resume: () => Promise<void>;
  seek: (seconds: number) => void;
  setVolume: (vol: number) => void;
  /** Tăng/giảm âm lượng theo bước (phím tắt). Giảm khi đang tắt tiếng không bật tiếng lại. */
  nudgeVolume: (delta: number) => void;
  setPlaybackRate: (rate: number) => void;
  setPreservesPitch: (preserve: boolean) => void;
  toggleMute: () => void;
  toggleRepeat: () => RepeatMode;
  playNext: (isCrossfade?: boolean, automatic?: boolean) => Promise<void>;
  playPrevious: () => Promise<void>;
  initAudioListeners: () => void;
  clearPlaybackError: () => void;

  /** Bấm lần 1 đặt A, lần 2 đặt B, lần 3 xóa đoạn lặp. */
  cycleAbLoop: () => void;
  clearAbLoop: () => void;
  toggleMiniPlayer: (open?: boolean) => void;
  setCrossfadeSeconds: (sec: number) => void;
  startSleepTimer: (minutes: number) => void;
  sleepAtEndOfTrack: () => void;
  cancelSleepTimer: () => void;
}

let sleepInterval: number | null = null;
let crossfadeTriggered = false;
// Gapless join: the next track was already started for this one (decided once per track).
let gaplessTriggered = false;
// Set right before a gapless playNext() so the transition waits for the tail instead of fading.
let gaplessJoin = false;
// Hand over to the next track this long before the end (timeupdate fires about every 250 ms).
// The old track still plays to its last sample on the other deck.
const GAPLESS_LEAD_SECONDS = 0.6;
// Load the next track on the idle deck this long before the end, so it can start at once.
const GAPLESS_PRELOAD_SECONDS = 10;
/** Value of pendingCrossfadeSeconds for a gapless join: no fade, start when the tail ends. */
const GAPLESS_JOIN = 0;
// Track (and its URL) being prepared, or already prepared, on the idle deck.
let gaplessPreload: { trackId: string; url: string } | null = null;
let recordedTrackId: string | null = null;
let activePlayRequest = 0;
let wantsPlayback = false;
let loadedTrackId: string | null = null;
let loadedPodcastId: string | null = null;
let lastObservedAudioTime: number | null = null;
let podcastPositionSaveTime = 0;
let accumulatedListenSeconds = 0;
let reportedListenSeconds = 0;
let remoteListenerCleanup: (() => void) | null = null;
let automaticTransitionPending = false;
let sleepVolumeAdjusted = false;
// Identifies the final fade of the running sleep timer; setting or cancelling a timer voids it.
let sleepFadeToken = 0;
// Fade length for the next playTrack() call when it should overlap the playing track
// (GAPLESS_JOIN = no overlap: start exactly when the playing track ends).
let pendingCrossfadeSeconds: number | null = null;
let effectsUnsubscribe: (() => void) | null = null;
// Start the automatic crossfade this long before its fade would have to begin, to cover
// timeupdate's ~250 ms granularity and the time the next track takes to start.
const CROSSFADE_LEAD_SECONDS = 1;
/** Listening needed before a track counts as played (or half the track, if shorter). */
const PLAY_COUNT_SECONDS = 30;

/** The entry that follows the current one, without moving the queue. */
/** Tracks in a row that failed to play; stops auto-skipping once the whole queue has failed. */
let consecutiveFailures = 0;
/** True while playNext() runs because the previous track failed (so the count is kept). */
let skippingAfterFailure = false;
const FAILURE_SKIP_DELAY_MS = 1200;
/**
 * Play request whose failure has been reported. A bad source both fires `error` on the element
 * and rejects play(), which must count once. Cleared when that request plays or is retried.
 */
let reportedFailureRequest: number | null = null;

/**
 * A track could not be played: show a notice (top-right, 10 s) and, when playback was
 * wanted and the queue has somewhere to go, move on to the next track.
 */
function reportPlaybackFailure(reason: string, requestId: number) {
  const queue = useQueueStore.getState();
  const track = queue.currentTrack;
  if (!track || reportedFailureRequest === requestId) return;
  reportedFailureRequest = requestId;
  const { repeatMode } = usePlayerStore.getState();
  consecutiveFailures++;
  const isStream = track.isLiveStream || track.source === 'radio';
  const hasNext = queue.currentIndex + 1 < queue.queue.length || (repeatMode === 'all' && queue.queue.length > 1);
  const allFailed = consecutiveFailures >= queue.queue.length;
  const skip = wantsPlayback && !isStream && hasNext && !allFailed;
  const after = skip
    ? ' Đang chuyển sang bài tiếp theo…'
    : wantsPlayback && !isStream && hasNext && allFailed
      ? ' Đã dừng vì không bài nào trong hàng đợi phát được.'
      : '';
  useToastStore.getState().show({ tone: 'error', title: `Không phát được "${track.title}"`, message: reason + after });
  if (!skip) return;
  setTimeout(() => {
    // The user may have picked another track or paused meanwhile.
    if (requestId !== activePlayRequest || !wantsPlayback || useQueueStore.getState().currentTrack?.id !== track.id) return;
    skippingAfterFailure = true;
    void usePlayerStore.getState().playNext(false, true).finally(() => { skippingAfterFailure = false; });
  }, FAILURE_SKIP_DELAY_MS);
}

function peekNextTrack(repeatMode: RepeatMode): Track | null {
  const { queue, currentIndex, currentTrack } = useQueueStore.getState();
  if (repeatMode === 'one') return currentTrack;
  if (currentIndex + 1 < queue.length) return queue[currentIndex + 1] ?? null;
  if (repeatMode === 'all' && queue.length > 0) return queue[0] ?? null;
  return null;
}

// A correction that arrives later than this into the track waits for the next play.
const LATE_LEVEL_CORRECTION_SECONDS = 30;

/**
 * Set the levelling gain for `track` on the active deck. An unmeasured local track starts at a
 * provisional gain, is measured first in line, and glides to its real gain if that arrives
 * early in the track.
 */
function applyLoudness(track: Track, requestId: number, rampSeconds = 0) {
  const { isLoudnessNormalizationEnabled, loudnessMode, loudnessTarget } = useAudioEffectsStore.getState();
  const setInfo = (loudnessInfo: LoudnessInfo) => usePlayerStore.setState({ loudnessInfo });
  if (!isLoudnessNormalizationEnabled) {
    audioEngine.setTrackGain(0, rampSeconds);
    setInfo({ state: 'off' });
    return;
  }
  const library = useLibraryStore.getState().tracks;
  const known = LoudnessService.gainFor(track, loudnessMode, loudnessTarget, library);
  if (loudnessMode === 'album') LoudnessService.requestAlbum(track, library);
  if (known) {
    audioEngine.setTrackGain(known.gainDb, rampSeconds);
    setInfo({ state: 'applied', ...known });
    return;
  }
  const provisional = LoudnessService.provisionalGainDb(loudnessTarget);
  audioEngine.setTrackGain(provisional, rampSeconds);
  const analyzing = LoudnessService.canAnalyze(track);
  setInfo({ state: 'provisional', gainDb: provisional, analyzing });
  if (!analyzing) return;
  void LoudnessService.request(track, true).then(() => {
    if (requestId !== activePlayRequest || useQueueStore.getState().currentTrack?.id !== track.id) return;
    const settings = useAudioEffectsStore.getState();
    if (!settings.isLoudnessNormalizationEnabled) return;
    const measured = LoudnessService.gainFor(track, settings.loudnessMode, settings.loudnessTarget, useLibraryStore.getState().tracks);
    if (!measured) {
      setInfo({ state: 'provisional', gainDb: provisional, analyzing: false });
      return;
    }
    if (audioEngine.getCurrentTime() > LATE_LEVEL_CORRECTION_SECONDS) {
      setInfo({ state: 'provisional', gainDb: provisional, analyzing: false });
      return;
    }
    audioEngine.setTrackGain(measured.gainDb, 2);
    setInfo({ state: 'applied', ...measured });
  });
}

/** Fade length for going from `outgoing` into `incoming`, or null for a plain transition. */
function planCrossfade(outgoing: Track | null, incoming: Track | null, seconds: number): number | null {
  if (!outgoing || !incoming || !wantsPlayback || seconds <= 0) return null;
  if (!audioEngine.canCrossfade() || useAudioOutputStore.getState().exclusiveEnabled) return null;
  const decision = decideCrossfade(outgoing, incoming, seconds, audioEngine.getDuration());
  return decision.ok ? decision.seconds : null;
}

/** Whether playback may run on from `outgoing` into `incoming` without a gap. */
function canJoinGapless(outgoing: Track, incoming: Track | null): incoming is Track {
  return Boolean(incoming) && incoming!.id !== outgoing.id && !outgoing.isLiveStream &&
    [outgoing, incoming!].every((track) => track.source !== 'radio' && track.source !== 'podcast') &&
    audioEngine.canCrossfade() && !useAudioOutputStore.getState().exclusiveEnabled;
}

/** Load the next track on the idle deck ahead of a gapless join. Best effort: playTrack() loads it anyway. */
function preloadNext(track: Track) {
  if (gaplessPreload?.trackId === track.id) return;
  const entry = { trackId: track.id, url: '' };
  gaplessPreload = entry;
  const isCurrent = () => gaplessPreload === entry;
  void AudioStorage.resolveTrackUrl(track, isCurrent).then((url) => {
    if (!isCurrent() || !url) return;
    entry.url = url;
    audioEngine.preload(url);
  }).catch(() => {});
}

// Start counting a new listen of the current track (new track or repeat-one loop).
function resetListenSession() {
  accumulatedListenSeconds = 0;
  reportedListenSeconds = 0;
  lastObservedAudioTime = null;
  recordedTrackId = null;
  ScrobbleService.resetTrack();
}

function flushListenTime() {
  if (recordedTrackId === null) return;
  const unreported = accumulatedListenSeconds - reportedListenSeconds;
  if (unreported <= 0) return;
  useStatsStore.getState().addListenTime(unreported, recordedTrackId);
  reportedListenSeconds = accumulatedListenSeconds;
}

function saveLoadedPodcastPosition() {
  if (!loadedPodcastId) return;
  void usePodcastStore.getState().saveEpisodePosition(
    loadedPodcastId, audioEngine.getCurrentTime(), audioEngine.getDuration(),
  );
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 0.8,
  isMuted: false,
  repeatMode: 'off',
  isLoading: false,
  isBuffering: false,
  playbackError: null,

  isMiniPlayer: false,
  crossfadeSeconds: 0,
  playbackRate: 1.0,
  preservesPitch: true,
  dominantColor: 'rgb(244, 63, 94)', // Default rose-500
  sleepTimerRemaining: null,
  sleepTimerTargetMinutes: null,
  sleepAtTrackEnd: false,
  loudnessInfo: { state: 'off' },
  abLoop: { a: null, b: null },

  initAudioListeners: () => {
    remoteListenerCleanup?.();
    remoteListenerCleanup = null;
    // The handlers below move with the active deck during a crossfade, so they must read
    // the element through the engine each time instead of holding one element.
    const audio = audioEngine.getAudioElement();
    const active = () => audioEngine.getAudioElement();
    audioEngine.setVolume(get().isMuted ? 0 : get().volume);
    audioEngine.setPlaybackRate(get().playbackRate);
    ScrobbleService.init();

    let lastRemoteBroadcast = 0;
    let lastRemoteCover: string | undefined;
    // The Web Remote only accepts small data URLs; build one from the stored thumbnail.
    let remoteCoverKey = '';
    let remoteCoverData = '';
    const remoteCoverFor = (track: Track | null): string => {
      const key = track?.coverId ? `id:${track.coverId}` : track?.coverUrl || '';
      if (key !== remoteCoverKey) {
        remoteCoverKey = key;
        remoteCoverData = '';
        const coverId = track?.coverId;
        if (coverId && !track?.coverUrl) {
          void CoverStore.getThumbDataUrl(coverId).then((dataUrl) => {
            if (remoteCoverKey !== key || !dataUrl) return;
            remoteCoverData = dataUrl;
            publishPlaybackState(useQueueStore.getState().currentTrack, get().isPlaying);
          });
        }
      }
      const legacy = track?.coverUrl?.startsWith('data:image/') ? track.coverUrl : '';
      return legacy || remoteCoverData;
    };
    const publishPlaybackState = (track: Track | null, isPlaying: boolean) => {
      const publish = window.electronAPI?.updatePlaybackState;
      if (!publish) return;
      const rawCover = remoteCoverFor(track);
      const coverUrl = rawCover.length <= 512_000 && rawCover.startsWith('data:image/') ? rawCover : '';
      publish({
        title: track?.title || 'VT Music Player Pro',
        artist: track?.artist || '',
        ...(coverUrl !== lastRemoteCover ? { coverUrl } : {}),
        isPlaying,
        currentTime: audioEngine.getCurrentTime(),
        duration: audioEngine.getDuration(),
        volume: get().volume,
      });
      lastRemoteCover = coverUrl;
    };

    audio.ontimeupdate = (event) => {
      if (event.isTrusted && audioEngine.hasExclusiveSession()) return;
      const ct = audioEngine.getCurrentTime();
      const dur = audioEngine.getDuration();
      set({ currentTime: ct });
      MediaSessionService.updatePositionState(dur, audioEngine.isExclusiveActive() ? 1 : get().playbackRate, ct);

      const currentTrack = useQueueStore.getState().currentTrack;
      if (currentTrack && currentTrack.id === loadedTrackId && !get().isLoading) {
        const delta = lastObservedAudioTime === null ? 0 : ct - lastObservedAudioTime;
        if (wantsPlayback && get().isPlaying && !active().seeking && delta > 0 && delta <= 2.5) {
          accumulatedListenSeconds += delta;
          ScrobbleService.checkAndScrobble(currentTrack, accumulatedListenSeconds, dur);
        }
        lastObservedAudioTime = ct;

        if (currentTrack.source === 'podcast' && Date.now() - podcastPositionSaveTime >= 15_000) {
          podcastPositionSaveTime = Date.now();
          saveLoadedPodcastPosition();
        }

        // A play counts once the track has actually sounded for 30 s, or half its length when
        // shorter; seeking and pausing add nothing, so a skipped track is not a play.
        const playThreshold = dur > 0 && Number.isFinite(dur) ? Math.min(PLAY_COUNT_SECONDS, dur / 2) : PLAY_COUNT_SECONDS;
        if (accumulatedListenSeconds >= playThreshold && recordedTrackId !== currentTrack.id) {
          recordedTrackId = currentTrack.id;
          reportedListenSeconds = accumulatedListenSeconds;
          useStatsStore.getState().recordTrackPlay(currentTrack, accumulatedListenSeconds);
        } else if (accumulatedListenSeconds - reportedListenSeconds >= 5) {
          flushListenTime();
        }
      }

      // Broadcast to Electron Web Remote & Tray every 1s
      const now = Date.now();
      if (now - lastRemoteBroadcast > 1000 && window.electronAPI?.updatePlaybackState) {
        lastRemoteBroadcast = now;
        publishPlaybackState(currentTrack, get().isPlaying);
      }

      // Crossfade: start the next track on the other deck while this one is still playing.
      const { crossfadeSeconds, playNext, isPlaying, repeatMode, abLoop } = get();
      if (
        crossfadeSeconds > 0 &&
        isPlaying &&
        // An A–B loop (or one being marked) keeps this track; B may lie inside the fade.
        abLoop.a === null &&
        !get().sleepAtTrackEnd &&
        !get().isLoading &&
        !crossfadeTriggered &&
        !automaticTransitionPending &&
        !audioEngine.hasExclusiveSession() &&
        dur > 0
      ) {
        const wallSecondsLeft = (dur - ct) / (get().playbackRate || 1);
        if (wallSecondsLeft <= crossfadeSeconds + CROSSFADE_LEAD_SECONDS) {
          // Decide once per track; a skipped transition ends on its own (gapless join).
          crossfadeTriggered = true;
          const seconds = planCrossfade(currentTrack, peekNextTrack(repeatMode), crossfadeSeconds);
          if (seconds !== null && wallSecondsLeft <= seconds + CROSSFADE_LEAD_SECONDS) {
            automaticTransitionPending = true;
            void playNext(true);
          } else if (seconds !== null) {
            // A short track caps the fade; check again closer to its end.
            crossfadeTriggered = false;
          }
        }
      }

      // Lặp đoạn A–B: quay về A khi chạm B.
      if (abLoop.a !== null && abLoop.b !== null && ct >= abLoop.b && !active().seeking) {
        audioEngine.seek(abLoop.a);
        set({ currentTime: abLoop.a });
        return;
      }

      // Gapless: nạp sẵn bài kế tiếp trên deck rảnh, rồi cho nó chạy đúng lúc bài này hết, kể cả
      // khi crossfade tắt hoặc bị bỏ qua (cùng album). Bài cũ phát trọn phần đuôi trên deck của nó.
      if (
        usePrefsStore.getState().gapless &&
        isPlaying &&
        abLoop.a === null &&
        !gaplessTriggered &&
        !automaticTransitionPending &&
        !get().sleepAtTrackEnd &&
        !get().isLoading &&
        repeatMode !== 'one' &&
        !audioEngine.hasExclusiveSession() &&
        dur > 0 &&
        currentTrack
      ) {
        const wallSecondsLeft = (dur - ct) / (get().playbackRate || 1);
        if (wallSecondsLeft <= GAPLESS_PRELOAD_SECONDS) {
          const upcoming = peekNextTrack(repeatMode);
          const joinable = canJoinGapless(currentTrack, upcoming);
          if (wallSecondsLeft <= GAPLESS_LEAD_SECONDS) {
            gaplessTriggered = true;
            if (joinable) {
              automaticTransitionPending = true;
              gaplessJoin = true;
              void playNext(true);
            }
          } else if (joinable) {
            preloadNext(upcoming);
          }
        }
      }
    };

    audio.onloadedmetadata = () => {
      if (audioEngine.hasExclusiveSession()) return;
      set({ duration: audioEngine.getDuration() });
      if (loadedPodcastId && audioEngine.getDuration() > 0) saveLoadedPodcastPosition();
      audioEngine.setPlaybackRate(get().playbackRate);
      crossfadeTriggered = false;
      gaplessTriggered = false;
    };

    audio.onplay = (event) => {
      if (event.isTrusted && audioEngine.hasExclusiveSession()) return;
      if (!wantsPlayback || (event.isTrusted && active().paused)) return;
      set({ isPlaying: true });
      MediaSessionService.setPlaybackState('playing');
      const track = useQueueStore.getState().currentTrack;
      if (track && window.electronAPI?.updateDiscordPresence) {
        window.electronAPI.updateDiscordPresence({
          title: track.title,
          artist: track.artist,
          duration: audioEngine.getDuration(),
          position: audioEngine.getCurrentTime(),
          isPlaying: true,
        });
      }
      publishPlaybackState(track, true);
    };

    audio.onplaying = () => {
      if (wantsPlayback && !active().paused && !audioEngine.hasExclusiveSession() && !active().error) {
        consecutiveFailures = 0;
        reportedFailureRequest = null;
        set({ isPlaying: true, isBuffering: false, playbackError: null });
      }
    };

    audio.onwaiting = () => {
      if (wantsPlayback && !active().paused && !audioEngine.hasExclusiveSession()) {
        set({ isBuffering: true });
      }
    };

    audio.onpause = (event) => {
      if (event.isTrusted && audioEngine.hasExclusiveSession()) return;
      if (event.isTrusted && !active().paused) return;
      flushListenTime();
      set({ isPlaying: false, isBuffering: false });
      MediaSessionService.setPlaybackState('paused');
      const track = useQueueStore.getState().currentTrack;
      if (track && window.electronAPI?.updateDiscordPresence) {
        window.electronAPI.updateDiscordPresence({
          title: track.title,
          artist: track.artist,
          duration: audioEngine.getDuration(),
          position: audioEngine.getCurrentTime(),
          isPlaying: false,
        });
      }
      publishPlaybackState(track, false);
    };

    audio.onended = (event) => {
      if (event.isTrusted && audioEngine.hasExclusiveSession()) return;
      if (get().isBuffering) set({ isBuffering: false });
      if (automaticTransitionPending || get().isLoading || !wantsPlayback) return;
      const { repeatMode, playNext, seek, resume } = get();
      const track = useQueueStore.getState().currentTrack;
      saveLoadedPodcastPosition();
      flushListenTime();
      lastObservedAudioTime = null;
      // B sát cuối bài: bài hết trước khi timeupdate kịp thấy điểm B.
      const { abLoop } = get();
      if (abLoop.a !== null && abLoop.b !== null) {
        seek(abLoop.a);
        void resume();
        return;
      }
      if (get().sleepAtTrackEnd) {
        // Sleep timer "end of this track": stop here, with the next entry loaded (paused) so
        // Play continues the queue in the morning.
        set({ sleepAtTrackEnd: false });
        const queueStore = useQueueStore.getState();
        let next: Track | null = null;
        if (repeatMode !== 'one') {
          next = queueStore.nextTrack(true);
          if (!next && repeatMode === 'all' && queueStore.queue.length > 0) {
            queueStore.setCurrentIndex(0, true);
            next = queueStore.queue[0] ?? null;
          }
        }
        if (next) void get().playTrack(next, false);
        else get().pause();
        return;
      }
      if (repeatMode === 'one') {
        if (!event.isTrusted && track) void get().playTrack(track);
        else {
          resetListenSession();
          seek(0);
          void resume();
        }
      } else {
        void playNext(false, true);
      }
    };

    audio.onerror = (e) => {
      const element = active();
      const error = element.error;
      if (audioEngine.hasExclusiveSession() || !error) return;
      if (error.code === MediaError.MEDIA_ERR_ABORTED) return;
      console.warn('Audio playback error:', e);
      AudioStorage.reportMediaError(element.getAttribute('src'));
      const code = error.code;
      const playbackError = code === MediaError.MEDIA_ERR_NETWORK
        ? 'Mất kết nối khi tải bài hát. Hãy kiểm tra mạng rồi thử lại.'
        : code === MediaError.MEDIA_ERR_DECODE
          ? 'Không thể giải mã tệp này. Hãy kiểm tra định dạng hoặc thử một bản nhạc khác.'
          : code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
            ? 'Định dạng hoặc nguồn phát này không được hỗ trợ.'
            : 'Không thể phát bài hát. Hãy thử phát lại.';
      set({ isPlaying: false, isLoading: false, isBuffering: false, playbackError });
      reportPlaybackFailure(playbackError, activePlayRequest);
    };

    // Listen for Web Remote events from phone via Electron
    const unsubscribeListeners: Array<() => void> = [];
    if (window.electronAPI?.onRemoteVolume) {
      unsubscribeListeners.push(window.electronAPI.onRemoteVolume((val: number) => {
        get().setVolume(val);
      }));
    }
    if (window.electronAPI?.onRemoteSeek) {
      unsubscribeListeners.push(window.electronAPI.onRemoteSeek((sec: number) => {
        get().seek(sec);
      }));
    }
    remoteListenerCleanup = () => unsubscribeListeners.forEach((unsubscribe) => unsubscribe());

    // Volume levelling: cached results, a background pass over the library, and live
    // re-application when its settings change.
    void LoudnessService.init();
    LoudnessService.startBackgroundSweep(
      () => useLibraryStore.getState().tracks,
      // Measuring decodes whole files; leave the CPU to a library scan while one runs.
      () => useAudioEffectsStore.getState().isLoudnessNormalizationEnabled && !useLibraryStore.getState().isLoadingFiles,
    );
    effectsUnsubscribe?.();
    effectsUnsubscribe = useAudioEffectsStore.subscribe((now, before) => {
      if (now.isLoudnessNormalizationEnabled === before.isLoudnessNormalizationEnabled &&
          now.loudnessMode === before.loudnessMode && now.loudnessTarget === before.loudnessTarget) return;
      const track = useQueueStore.getState().currentTrack;
      if (track && loadedTrackId === track.id && !audioEngine.hasExclusiveSession()) {
        applyLoudness(track, activePlayRequest, 0.5);
      }
    });

    MediaSessionService.setupHandlers({
      onPlay: () => get().resume(),
      onPause: () => get().pause(),
      onNext: () => get().playNext(),
      onPrev: () => get().playPrevious(),
      onSeek: (seconds) => get().seek(seconds),
      onSeekBy: (seconds) => get().seek(audioEngine.getCurrentTime() + seconds),
    });
  },

  playTrack: async (track: Track, autoplay = true, startAt = 0) => {
    // Only playNext() sets this, right before calling us; any other call is a plain cut.
    const crossfadeSeconds = autoplay ? pendingCrossfadeSeconds : null;
    pendingCrossfadeSeconds = null;
    automaticTransitionPending = false;
    if (get().abLoop.a !== null) set({ abLoop: { a: null, b: null } });
    crossfadeTriggered = false;
    gaplessTriggered = false;
    audioEngine.cancelFade();
    const requestId = ++activePlayRequest;
    if (!skippingAfterFailure) consecutiveFailures = 0;
    if (loadedPodcastId !== track.id) saveLoadedPodcastPosition();
    loadedPodcastId = null;
    loadedTrackId = null;
    wantsPlayback = autoplay;
    // A crossfade moves the playing track to the other deck, where it keeps sounding;
    // otherwise any tail still fading from an earlier crossfade stops now.
    const preloaded = gaplessPreload?.trackId === track.id ? gaplessPreload.url : '';
    gaplessPreload = null;
    const fadingUrl = crossfadeSeconds !== null ? audioEngine.beginCrossfade() : '';
    if (crossfadeSeconds === null) {
      audioEngine.stopOutgoing();
      audioEngine.discardPreload();
    }
    audioEngine.getAudioElement().pause();

    flushListenTime();
    resetListenSession();
    set({ isPlaying: false, isLoading: true, isBuffering: false, currentTime: startAt, duration: track.duration || 0, playbackError: null });

    await audioEngine.stopExclusive();
    if (requestId !== activePlayRequest) return;
    useAudioOutputStore.setState({ status: { mode: 'shared' } });
    const { exclusiveEnabled, endpointId } = useAudioOutputStore.getState();
    const useExclusive = exclusiveEnabled && !get().isMuted && get().volume > 0
      ? await audioEngine.openExclusive(track, endpointId, () => AudioStorage.getAudioSource(track))
      : false;
    if (requestId !== activePlayRequest) return;
    try {
      if (!useExclusive) {
        // A preloaded track keeps its URL: Subsonic builds a new one every time.
        const validUrl = (crossfadeSeconds !== null && preloaded) ||
          await AudioStorage.resolveTrackUrl(track, () => requestId === activePlayRequest);
        if (requestId !== activePlayRequest) return;
        if (!validUrl) throw new Error('Audio source unavailable');
        audioEngine.load(validUrl);
        AudioStorage.retainPlaybackUrl(validUrl, fadingUrl);
        audioEngine.setPlaybackRate(get().playbackRate);
        applyLoudness(track, requestId);
        // A preloaded deck fired loadedmetadata before it became the active one.
        const known = audioEngine.getDuration();
        if (Number.isFinite(known) && known > 0) set({ duration: known });
      } else {
        AudioStorage.retainPlaybackUrl('');
        set({ loudnessInfo: { state: 'exclusive' } });
        set({ duration: audioEngine.getDuration() });
      }
      loadedTrackId = track.id;
      loadedPodcastId = track.source === 'podcast' ? track.id : null;
      if (startAt > 0) audioEngine.seek(startAt);
    } catch (err) {
      if (requestId !== activePlayRequest) return;
      console.warn('Could not prepare audio source:', err);
      audioEngine.stopOutgoing();
      const playbackError = 'Không thể mở nguồn phát. Hãy kiểm tra tệp hoặc kết nối rồi thử lại.';
      set({ isPlaying: false, isLoading: false, playbackError });
      reportPlaybackFailure(playbackError, requestId);
      return;
    }
    if (requestId !== activePlayRequest) return;
    MediaSessionService.updateMetadata(track, '');

    // Artwork for the OS media overlay and the dynamic accent colour.
    if (hasTrackCover(track)) {
      void resolveTrackCoverUrl(track, 512).then((artworkUrl) => {
        if (requestId !== activePlayRequest) return;
        if (artworkUrl) MediaSessionService.updateMetadata(track, artworkUrl);
      });
      void resolveTrackCoverUrl(track, 96).then((thumbUrl) =>
        ColorExtractor.extractDominantColor(thumbUrl, track.coverId || track.coverUrl || undefined)
      ).then((color) => {
        if (requestId === activePlayRequest) set({ dominantColor: color });
      });
    } else {
      set({ dominantColor: 'rgb(244, 63, 94)' });
    }

    // Update Discord Presence
    if (window.electronAPI?.updateDiscordPresence) {
      window.electronAPI.updateDiscordPresence({
        title: track.title,
        artist: track.artist,
        duration: track.duration,
        position: 0,
        isPlaying: wantsPlayback,
      });
    }

    // Auto-enrich technical audio specs in background if missing
    if (track.source === 'local') {
      const queuedTrack = useQueueStore.getState().currentTrack;
      const liveTrack = useLibraryStore.getState().tracks.find((item) => item.id === track.id) ?? track;
      void MetadataService.enrichForPlayback(liveTrack).then((enriched) => {
        if (enriched !== liveTrack) void useLibraryStore.getState().applyEnrichment(track.id, liveTrack, enriched).catch(() => {});
        if (enriched !== track && requestId === activePlayRequest && queuedTrack?.id === track.id &&
            useQueueStore.getState().currentTrack === queuedTrack) {
          if (enriched !== liveTrack) useQueueStore.getState().updateCurrentTrack(enriched);
        }
      });
    }

    const normalVol = get().isMuted ? 0 : get().volume;

    try {
      lastObservedAudioTime = startAt;
      if (!wantsPlayback) {
        audioEngine.stopOutgoing();
        audioEngine.setVolume(normalVol);
        audioEngine.pause();
        set({ isPlaying: false, isLoading: false });
        return;
      }
      audioEngine.setVolume(normalVol);
      if (crossfadeSeconds === GAPLESS_JOIN && !useExclusive) {
        await audioEngine.waitForTail();
        if (requestId !== activePlayRequest) return;
        if (!wantsPlayback) {
          set({ isPlaying: false, isLoading: false });
          return;
        }
      }
      await audioEngine.play();
      if (requestId !== activePlayRequest) return;
      // The incoming deck is sounding (at gain 0): now run both equal-power ramps together.
      if (crossfadeSeconds && !useExclusive) audioEngine.runCrossfade(crossfadeSeconds);
      set({ isPlaying: wantsPlayback, isLoading: false, playbackError: null });
      // Measure what plays next while this track plays, so it starts at its real level.
      const upcoming = peekNextTrack(get().repeatMode);
      if (upcoming && upcoming.id !== track.id) void LoudnessService.request(upcoming, true);
    } catch (err) {
      if (requestId !== activePlayRequest) return;
      audioEngine.stopOutgoing();
      if (!wantsPlayback) {
        set({ isPlaying: false, isLoading: false });
        return;
      }
      console.warn('Play track failed:', err);
      const playbackError = 'Không thể phát bài hát. Hãy kiểm tra tệp hoặc kết nối rồi thử lại.';
      set({ isPlaying: false, isLoading: false, isBuffering: false, playbackError });
      reportPlaybackFailure(playbackError, requestId);
    }
  },

  clearPlaybackError: () => set({ playbackError: null }),

  setPlaybackRate: (rate: number) => {
    if (audioEngine.hasExclusiveSession()) return;
    const safeRate = Math.max(0.5, Math.min(2.0, rate));
    audioEngine.setPlaybackRate(safeRate);
    set({ playbackRate: safeRate });
  },

  setPreservesPitch: (preserve: boolean) => {
    audioEngine.setPreservesPitch(preserve);
    set({ preservesPitch: preserve });
  },

  togglePlay: async () => {
    const { isPlaying, isLoading, resume, pause } = get();
    if (isPlaying || (isLoading && wantsPlayback)) {
      pause();
    } else {
      await resume();
    }
  },

  pause: () => {
    wantsPlayback = false;
    automaticTransitionPending = false;
    crossfadeTriggered = false;
    gaplessTriggered = false;
    pendingCrossfadeSeconds = null;
    audioEngine.cancelFade();
    saveLoadedPodcastPosition();
    flushListenTime();
    lastObservedAudioTime = null;
    // Pausing mid-crossfade drops the old track's tail; the new one resumes at full level.
    audioEngine.stopOutgoing();
    audioEngine.pause();
    set({ isPlaying: false, isBuffering: false });
  },

  stopAndClear: () => {
    wantsPlayback = false;
    automaticTransitionPending = false;
    crossfadeTriggered = false;
    gaplessTriggered = false;
    audioEngine.cancelFade();
    activePlayRequest++;
    saveLoadedPodcastPosition();
    loadedPodcastId = null;
    flushListenTime();
    void audioEngine.stopExclusive();
    useAudioOutputStore.setState({ status: { mode: 'shared' } });
    pendingCrossfadeSeconds = null;
    gaplessPreload = null;
    audioEngine.discardPreload();
    audioEngine.stopOutgoing();
    audioEngine.pause();
    audioEngine.load('');
    loadedTrackId = null;
    AudioStorage.retainPlaybackUrl('');
    audioEngine.setVolume(get().isMuted ? 0 : get().volume);
    resetListenSession();
    set({ isPlaying: false, isLoading: false, isBuffering: false, currentTime: 0, duration: 0 });
  },

  resume: async () => {
    const currentTrack = useQueueStore.getState().currentTrack;
    if (!currentTrack) return;
    wantsPlayback = true;
    if (get().isLoading) return;
    reportedFailureRequest = null;
    const requestId = activePlayRequest;
    const stillSelected = () => wantsPlayback && requestId === activePlayRequest &&
      useQueueStore.getState().currentTrack?.id === currentTrack.id;

    set({ isLoading: true });
    try {
      if (audioEngine.isExclusiveActive()) {
        await audioEngine.play();
        if (stillSelected()) set({ playbackError: null });
        return;
      }
      const { status, exclusiveEnabled } = useAudioOutputStore.getState();
      if (!audioEngine.getAudioElement().getAttribute('src') && exclusiveEnabled && status.mode === 'shared') {
        await get().playTrack(currentTrack);
        return;
      }
      const isCurrent = () => stillSelected() && !audioEngine.hasExclusiveSession();
      const audioEl = audioEngine.getAudioElement();
      // A paused stream already has a live URL and buffered bytes.
      const reuseStream = currentTrack.source !== 'local' && loadedTrackId === currentTrack.id &&
        Boolean(audioEl.getAttribute('src')) && !audioEl.error;
      const validUrl = reuseStream ? audioEl.src : await AudioStorage.resolveTrackUrl(currentTrack, isCurrent);
      if (!isCurrent()) return;
      if (!validUrl) throw new Error('Audio source unavailable');
      // Compare the raw attribute: audio.src is the browser-normalised URL, which
      // may encode a vtmedia:// path differently and force a reload from 0:00.
      const loadedSrc = audioEl.getAttribute('src');
      if (loadedTrackId !== currentTrack.id || !loadedSrc || audioEl.error ||
          (loadedSrc !== validUrl && audioEl.src !== validUrl)) {
        audioEngine.load(validUrl);
        loadedTrackId = currentTrack.id;
        loadedPodcastId = currentTrack.source === 'podcast' ? currentTrack.id : null;
        AudioStorage.retainPlaybackUrl(validUrl);
      }
      const interruptedPosition = audioEngine.takeInterruptedPosition();
      if (interruptedPosition !== null) audioEngine.seek(interruptedPosition);
      audioEngine.setPlaybackRate(get().playbackRate);
      lastObservedAudioTime = audioEngine.getCurrentTime();
      await audioEngine.play();
      if (isCurrent()) set({ isPlaying: true, playbackError: null });
    } catch (err) {
      if (!stillSelected()) return;
      const audio = audioEngine.getAudioElement();
      if (!audio.paused && !audio.error && audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return;
      console.warn('Resume failed:', err);
      set({ isPlaying: false, isBuffering: false, playbackError: 'Không thể tiếp tục phát bài hát. Hãy thử lại.' });
    } finally {
      if (requestId === activePlayRequest) set({ isLoading: false });
    }
  },

  seek: (seconds: number) => {
    if (!Number.isFinite(seconds)) return;
    const duration = audioEngine.getDuration();
    // Keep the store in step with the engine, which clamps to the track length.
    const target = Math.max(0, Number.isFinite(duration) && duration > 0 ? Math.min(seconds, duration) : seconds);
    audioEngine.seek(target);
    lastObservedAudioTime = target;
    // Seeking back before the fade point makes the crossfade decision again.
    if (!automaticTransitionPending) { crossfadeTriggered = false; gaplessTriggered = false; }
    set({ currentTime: target });
  },

  setVolume: (vol: number) => {
    if (audioEngine.hasExclusiveSession()) return;
    const safeVol = Math.max(0, Math.min(1, vol));
    audioEngine.setVolume(safeVol);
    set({ volume: safeVol, isMuted: safeVol === 0 });
  },

  nudgeVolume: (delta: number) => {
    const { isMuted, volume, setVolume } = get();
    const next = Math.max(0, Math.min(1, volume + delta));
    if (isMuted && delta < 0) {
      if (!audioEngine.hasExclusiveSession()) set({ volume: next });
      return;
    }
    setVolume(next);
  },

  toggleMute: () => {
    if (audioEngine.hasExclusiveSession()) return;
    const { isMuted, volume } = get();
    if (isMuted) {
      const prev = volume > 0 ? volume : 0.8;
      audioEngine.setVolume(prev);
      set({ isMuted: false, volume: prev });
    } else {
      audioEngine.setVolume(0);
      set({ isMuted: true });
    }
  },

  toggleRepeat: () => {
    const modes: RepeatMode[] = ['off', 'all', 'one'];
    const nextIndex = (modes.indexOf(get().repeatMode) + 1) % modes.length;
    const nextMode = modes[nextIndex];
    set({ repeatMode: nextMode });
    return nextMode;
  },

  playNext: async (isCrossfade = false, automatic = isCrossfade) => {
    const queueStore = useQueueStore.getState();
    const { repeatMode, playTrack, seek, resume, crossfadeSeconds } = get();
    const outgoing = queueStore.currentTrack;
    if (!isCrossfade) {
      automaticTransitionPending = false;
      gaplessJoin = false;
      crossfadeTriggered = true;
      audioEngine.cancelFade();
      audioEngine.setVolume(get().isMuted ? 0 : get().volume);
    }

    // An automatic transition must honour repeat-one instead of advancing.
    if (isCrossfade && repeatMode === 'one' && outgoing) {
      await playTrack(outgoing);
      return;
    }

    // Next while playing crossfades too (same rules as the automatic transition).
    const start = (track: Track) => {
      pendingCrossfadeSeconds = planCrossfade(outgoing, track, crossfadeSeconds);
      if (gaplessJoin) {
        // Gapless join: only when the regular crossfade does not apply.
        if (pendingCrossfadeSeconds === null && outgoing && audioEngine.canCrossfade()) pendingCrossfadeSeconds = GAPLESS_JOIN;
        gaplessJoin = false;
      }
      return playTrack(track);
    };
    const nextTrack = queueStore.nextTrack(automatic);
    if (nextTrack) {
      await start(nextTrack);
    } else if (repeatMode === 'all' && queueStore.queue.length > 0) {
      queueStore.setCurrentIndex(0, automatic);
      const first = queueStore.queue[0];
      if (first) {
        await start(first);
      }
    } else if (repeatMode === 'one') {
      resetListenSession();
      seek(0);
      await resume();
    } else {
      gaplessJoin = false;
      const related = automatic && usePrefsStore.getState().autoplayRelated && outgoing?.source === 'local'
        ? pickRelatedTrack(
          useLibraryStore.getState().tracks,
          outgoing,
          new Set(queueStore.queue.map((entry) => entry.id)),
        )
        : null;
      if (related) {
        queueStore.addToQueue(related);
        const queued = useQueueStore.getState().nextTrack(true);
        if (queued) {
          useToastStore.getState().show({ tone: 'info', title: 'Tự phát tiếp', message: `Hết hàng đợi, đang phát "${queued.title}" – ${queued.artist}.` });
          await start(queued);
          return;
        }
      }
      get().pause();
    }
  },

  playPrevious: async () => {
    const { currentTime, seek, playTrack } = get();
    automaticTransitionPending = false;
    crossfadeTriggered = true;
    audioEngine.cancelFade();
    audioEngine.setVolume(get().isMuted ? 0 : get().volume);
    if (currentTime > 3) {
      seek(0);
      return;
    }

    const queueStore = useQueueStore.getState();
    const prev = queueStore.prevTrack();
    if (prev) {
      await playTrack(prev);
    } else {
      seek(0);
    }
  },

  cycleAbLoop: () => {
    const { abLoop, currentTime, duration } = get();
    if (!(duration > 0) || audioEngine.hasExclusiveSession()) return;
    if (abLoop.a === null) set({ abLoop: { a: currentTime, b: null } });
    else if (abLoop.b === null) {
      // Đoạn lặp tối thiểu 1 giây; B trước A thì đổi chỗ.
      const a = Math.min(abLoop.a, currentTime);
      const b = Math.max(abLoop.a, currentTime);
      set({ abLoop: b - a >= 1 ? { a, b } : { a: abLoop.a, b: null } });
    } else set({ abLoop: { a: null, b: null } });
  },

  clearAbLoop: () => set({ abLoop: { a: null, b: null } }),

  toggleMiniPlayer: (open?: boolean) => {
    const next = typeof open === 'boolean' ? open : !get().isMiniPlayer;
    set({ isMiniPlayer: next });
    // HTML fullscreen (e.g. the ambient visualizer) would otherwise keep the window full screen.
    if (next && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    if (window.electronAPI?.setMiniPlayer) {
      void window.electronAPI.setMiniPlayer(next);
    }
  },

  setCrossfadeSeconds: (sec: number) => {
    set({ crossfadeSeconds: Math.max(0, Math.min(10, sec)) });
  },

  sleepAtEndOfTrack: () => {
    get().cancelSleepTimer();
    set({ sleepAtTrackEnd: true });
  },

  startSleepTimer: (minutes: number) => {
    set({ sleepAtTrackEnd: false });
    sleepFadeToken++;
    if (sleepInterval) {
      clearInterval(sleepInterval);
      sleepInterval = null;
    }
    if (sleepVolumeAdjusted && !audioEngine.hasExclusiveSession()) {
      audioEngine.setVolume(get().isMuted ? 0 : get().volume);
    }
    sleepVolumeAdjusted = false;

    const totalSeconds = Math.max(1, minutes) * 60;
    set({
      sleepTimerRemaining: totalSeconds,
      sleepTimerTargetMinutes: minutes,
    });

    sleepInterval = window.setInterval(() => {
      const remaining = get().sleepTimerRemaining;
      if (remaining === null || remaining <= 1) {
        if (sleepInterval) clearInterval(sleepInterval);
        sleepInterval = null;
        set({ sleepTimerRemaining: null, sleepTimerTargetMinutes: null });

        if (audioEngine.isExclusiveActive()) {
          get().pause();
          return;
        }
        sleepVolumeAdjusted = true;
        const token = ++sleepFadeToken;
        // The time is up: stop even when a track change or a volume change cut the fade short.
        audioEngine.fadeVolume(0, 3000).then(() => {
          if (token !== sleepFadeToken) return;
          get().pause();
          sleepVolumeAdjusted = false;
          audioEngine.setVolume(get().isMuted ? 0 : get().volume);
        });
      } else {
        // Skip while a track-transition fade runs: setVolume() would cancel it.
        if (remaining <= 15 && !audioEngine.hasExclusiveSession() && !get().isMuted && !audioEngine.isFading()) {
          const fadeProgress = remaining / 15;
          audioEngine.setVolume(get().volume * fadeProgress);
          sleepVolumeAdjusted = true;
        }
        set({ sleepTimerRemaining: remaining - 1 });
      }
    }, 1000);
  },

  cancelSleepTimer: () => {
    sleepFadeToken++;
    if (sleepInterval) {
      clearInterval(sleepInterval);
      sleepInterval = null;
    }
    if (sleepVolumeAdjusted && !audioEngine.hasExclusiveSession()) {
      audioEngine.setVolume(get().isMuted ? 0 : get().volume);
    }
    sleepVolumeAdjusted = false;
    set({ sleepTimerRemaining: null, sleepTimerTargetMinutes: null, sleepAtTrackEnd: false });
  },
}));
