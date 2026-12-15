import { delMany, getMany, set, setMany } from 'idb-keyval';
import type { RepeatMode, Track } from '../types';
import { useQueueStore } from '../stores/useQueueStore';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useLibraryStore } from '../stores/useLibraryStore';
import { useSubsonicStore } from '../stores/useSubsonicStore';
import { useAudioOutputStore } from '../stores/useAudioOutputStore';
import { readPrefs } from '../stores/usePrefsStore';

const SESSION_KEY = 'vt_music_session';
const QUEUE_KEY = 'vt_music_session_queue';
const SAVE_DEBOUNCE_MS = 600;
const POSITION_SAVE_INTERVAL_MS = 5000;
const PLAY_MODES_KEY = 'vt_music_play_modes';

/** Shuffle and repeat live apart from the queue so they survive an empty queue too. */
function readPlayModes(): { shuffle: boolean; repeat: RepeatMode } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(PLAY_MODES_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return null;
    const repeat: RepeatMode = raw.repeat === 'one' || raw.repeat === 'all' ? raw.repeat : 'off';
    return { shuffle: raw.shuffle === true, repeat };
  } catch {
    return null;
  }
}

function savePlayModes(): void {
  try {
    localStorage.setItem(PLAY_MODES_KEY, JSON.stringify({
      shuffle: useQueueStore.getState().isShuffled,
      repeat: usePlayerStore.getState().repeatMode,
    }));
  } catch {
    /* best effort */
  }
}

interface TrackRef {
  id: string;
  entryId?: string;
  /** Only for sources that are not in the library (radio, podcast). */
  track?: Track;
}

interface PlaybackSettings {
  volume: number;
  isMuted: boolean;
  repeatMode: RepeatMode;
  playbackRate: number;
  preservesPitch: boolean;
  crossfadeSeconds: number;
}

interface QueueSnapshot {
  /** Queue in its original (unshuffled) order. */
  entries: TrackRef[];
  /** Indexes into `entries` in the order the queue currently plays. */
  order: number[];
  shuffled: boolean;
}

interface SessionRecord extends QueueSnapshot {
  v: 1;
  index: number;
  position: number;
  playback: PlaybackSettings;
}

interface SavedQueue extends QueueSnapshot {
  revision: string;
}

interface SavedPlayback {
  v: 2;
  queueRevision: string;
  entryId?: string;
  position: number;
  playback: PlaybackSettings;
}

function toRef(track: Track): TrackRef {
  if (track.source === 'radio' || track.source === 'podcast') {
    const { fileHandle: _file, queueEntryId: _entry, ...plain } = track;
    return { id: track.id, entryId: track.queueEntryId, track: plain };
  }
  return { id: track.id, entryId: track.queueEntryId };
}

function snapshotQueue({ queue, originalQueue, isShuffled }: ReturnType<typeof useQueueStore.getState>): SavedQueue {
  const indexByEntry = new Map<string, number>();
  originalQueue.forEach((track, i) => {
    if (track.queueEntryId) indexByEntry.set(track.queueEntryId, i);
  });
  let order = queue.map((track) => indexByEntry.get(track.queueEntryId ?? '') ?? -1);
  if (order.some((i) => i < 0)) order = originalQueue.map((_, i) => i);
  return {
    revision: Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
    entries: originalQueue.map(toRef),
    order,
    shuffled: isShuffled,
  };
}

function snapshotPlayback(queueRevision: string, current?: Track): SavedPlayback {
  const player = usePlayerStore.getState();
  return {
    v: 2,
    queueRevision,
    entryId: current?.queueEntryId,
    position: current && !current.isLiveStream ? player.currentTime : 0,
    playback: {
      volume: player.volume,
      isMuted: player.isMuted,
      repeatMode: player.repeatMode,
      playbackRate: player.playbackRate,
      preservesPitch: player.preservesPitch,
      crossfadeSeconds: player.crossfadeSeconds,
    },
  };
}

let persisting = false;
let sessionForgotten = false;
let savedQueue: { state: ReturnType<typeof useQueueStore.getState>; revision: string } | undefined;
let pendingWrite = Promise.resolve();
let saveTimer: number | undefined;
let lastPositionSave = 0;

function sameQueueStructure(a: ReturnType<typeof useQueueStore.getState>, b: typeof a): boolean {
  return a.queue === b.queue && a.originalQueue === b.originalQueue && a.isShuffled === b.isShuffled;
}

async function writeNow(): Promise<void> {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  if (!persisting || sessionForgotten) return pendingWrite;
  const state = useQueueStore.getState();
  const playback = snapshotPlayback('', state.queue[state.currentIndex]);
  pendingWrite = pendingWrite.then(async () => {
    if (savedQueue && sameQueueStructure(savedQueue.state, state)) {
      await set(SESSION_KEY, { ...playback, queueRevision: savedQueue.revision });
      return;
    }
    const queue = snapshotQueue(state);
    await setMany([
      [QUEUE_KEY, queue],
      [SESSION_KEY, { ...playback, queueRevision: queue.revision }],
    ]);
    savedQueue = { state, revision: queue.revision };
  }).catch((error) => {
    console.warn('Failed to save the session:', error);
  });
  return pendingWrite;
}

function scheduleSave(): void {
  if (!persisting || sessionForgotten || saveTimer !== undefined) return;
  saveTimer = window.setTimeout(() => void writeNow(), SAVE_DEBOUNCE_MS);
}

/** Write the session immediately (used before quitting). */
export function flushSession(): Promise<void> {
  return writeNow();
}

function startPersisting(): void {
  if (persisting) return;
  persisting = true;
  useQueueStore.subscribe((state, previous) => {
    if (state.isShuffled !== previous.isShuffled) savePlayModes();
    const structureChanged = !sameQueueStructure(state, previous);
    const selected = state.selectionVersion !== previous.selectionVersion;
    if (sessionForgotten && (selected || (structureChanged && (
      state.isShuffled !== previous.isShuffled ||
      state.queue.length !== previous.queue.length ||
      state.queue.some((entry, index) => entry.queueEntryId !== previous.queue[index]?.queueEntryId)
    )))) sessionForgotten = false;
    if (structureChanged || selected || state.currentIndex !== previous.currentIndex) scheduleSave();
  });
  usePlayerStore.subscribe((state, previous) => {
    if (state.repeatMode !== previous.repeatMode) savePlayModes();
    if (state.isPlaying !== previous.isPlaying && !state.isPlaying) {
      void writeNow();
      return;
    }
    if (
      state.volume !== previous.volume || state.isMuted !== previous.isMuted ||
      state.repeatMode !== previous.repeatMode || state.playbackRate !== previous.playbackRate ||
      state.preservesPitch !== previous.preservesPitch || state.crossfadeSeconds !== previous.crossfadeSeconds
    ) {
      scheduleSave();
      return;
    }
    if (state.currentTime !== previous.currentTime && Date.now() - lastPositionSave > POSITION_SAVE_INTERVAL_MS) {
      lastPositionSave = Date.now();
      scheduleSave();
    }
  });
  window.addEventListener('pagehide', () => void writeNow());
}

function applyPlayback(settings: PlaybackSettings): void {
  const player = usePlayerStore.getState();
  const volume = Number.isFinite(settings.volume) && settings.volume > 0 ? settings.volume : 0.8;
  player.setVolume(Math.min(1, volume));
  if (settings.isMuted) usePlayerStore.getState().toggleMute();
  player.setPlaybackRate(settings.playbackRate);
  player.setPreservesPitch(settings.preservesPitch);
  player.setCrossfadeSeconds(settings.crossfadeSeconds);
  usePlayerStore.setState({ repeatMode: settings.repeatMode });
}

async function restoreQueue(record: QueueSnapshot, selectedIndex: number, savedPosition: number): Promise<void> {
  const library = new Map(useLibraryStore.getState().tracks.map((track) => [track.id, track]));
  const resolved: Array<Track | null> = record.entries.map((ref, i) => {
    const base = ref.track ?? library.get(ref.id);
    return base ? { ...base, queueEntryId: ref.entryId ?? `queue_restored_${i}` } : null;
  });
  const originalQueue = resolved.filter((track): track is Track => track !== null);
  if (originalQueue.length === 0) return;

  const order = Array.isArray(record.order) && record.order.length === record.entries.length
    ? record.order : record.entries.map((_, i) => i);
  const queue = order.map((i) => resolved[i]).filter((track): track is Track => Boolean(track));
  const wanted = resolved[order[selectedIndex] ?? -1] ?? null;
  const found = wanted ? queue.indexOf(wanted) : -1;
  const currentIndex = found >= 0 ? found : 0;
  const currentTrack = queue[currentIndex] ?? null;
  useQueueStore.setState({
    queue,
    originalQueue,
    currentIndex: currentTrack ? currentIndex : -1,
    currentTrack,
    isShuffled: record.shuffled,
  });
  if (!currentTrack || currentTrack.isLiveStream) return;

  // Load the track paused at its saved position. Skipped when the load would need the
  // network before it is ready, or would grab the audio device in exclusive mode.
  const subsonicReady = currentTrack.source !== 'subsonic' || useSubsonicStore.getState().config.connected;
  if (!subsonicReady || useAudioOutputStore.getState().exclusiveEnabled) return;
  const position = found >= 0 && savedPosition > 3 ? savedPosition : 0;
  await usePlayerStore.getState().playTrack(currentTrack, false, position);
  if (usePlayerStore.getState().playbackError) usePlayerStore.setState({ playbackError: null });
}

/**
 * Bring back the previous queue (paused, at the saved position) and playback settings,
 * then start saving changes. Call after the library has loaded.
 */
export async function restoreSession(): Promise<void> {
  try {
    const [record, queue] = await getMany<SessionRecord | SavedPlayback | SavedQueue>([SESSION_KEY, QUEUE_KEY]) as
      [SessionRecord | SavedPlayback | undefined, SavedQueue | undefined];
    const prefs = readPrefs();
    if (record?.playback && prefs.rememberPlayback) applyPlayback(record.playback);
    if (prefs.restoreQueue && record?.v === 1) {
      await restoreQueue(record, record.index, record.position);
    } else if (prefs.restoreQueue && record?.v === 2 && queue?.revision === record.queueRevision) {
      const selected = record.entryId === undefined ? -1 :
        queue.order.findIndex((index) => queue.entries[index]?.entryId === record.entryId);
      await restoreQueue(queue, selected, record.position);
    }
    if (readPrefs().rememberPlayback) {
      const modes = readPlayModes();
      if (modes) {
        usePlayerStore.setState({ repeatMode: modes.repeat });
        // A restored queue keeps the order it was saved in; otherwise just bring the mode back.
        if (useQueueStore.getState().queue.length === 0) useQueueStore.setState({ isShuffled: modes.shuffle });
      }
    }
  } catch (error) {
    console.warn('Could not restore the previous session:', error);
  } finally {
    startPersisting();
  }
}

/** Forget the saved queue so the next launch starts empty. */
export async function clearSavedSession(): Promise<void> {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  sessionForgotten = true;
  const clearing = pendingWrite.then(async () => {
    await delMany([SESSION_KEY, QUEUE_KEY]);
    savedQueue = undefined;
  });
  pendingWrite = clearing.catch(() => {});
  await clearing;
}
