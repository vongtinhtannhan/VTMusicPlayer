import { create } from 'zustand';
import type { Track } from '../types';

let queueEntryCounter = 0;

function createQueueEntry(track: Track): Track {
  queueEntryCounter += 1;
  return { ...track, queueEntryId: `queue_${Date.now()}_${queueEntryCounter}` };
}

function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

interface QueueState {
  queue: Track[];
  originalQueue: Track[];
  currentIndex: number;
  currentTrack: Track | null;
  isShuffled: boolean;
  selectionVersion: number;

  setQueue: (tracks: Track[], startIndex?: number) => void;
  addToQueue: (track: Track) => void;
  addTracksToQueue: (tracks: Track[]) => void;
  removeFromQueue: (index: number) => { wasCurrent: boolean; currentTrack: Track | null };
  removeTracksById: (trackIds: string[]) => { wasCurrent: boolean; currentTrack: Track | null };
  clearQueue: () => Track | null;
  setCurrentIndex: (index: number, automatic?: boolean) => void;
  nextTrack: (automatic?: boolean) => Track | null;
  prevTrack: () => Track | null;
  toggleShuffle: () => boolean;
  updateCurrentTrack: (track: Track) => void;
  refreshTrack: (track: Track) => void;
}

export const useQueueStore = create<QueueState>((set, get) => ({
  queue: [],
  originalQueue: [],
  currentIndex: -1,
  currentTrack: null,
  isShuffled: false,
  selectionVersion: 0,

  refreshTrack: (track) => {
    const { queue, originalQueue, currentIndex } = get();
    if (!queue.some((entry) => entry.id === track.id)) return;
    const refresh = (entry: Track) => entry.id === track.id
      ? { ...track, queueEntryId: entry.queueEntryId }
      : entry;
    const updatedQueue = queue.map(refresh);
    set({
      queue: updatedQueue,
      originalQueue: originalQueue.map(refresh),
      currentTrack: updatedQueue[currentIndex] || null,
    });
  },

  updateCurrentTrack: (track) => {
    const { queue, originalQueue, currentTrack } = get();
    const entryId = currentTrack?.queueEntryId || track.queueEntryId;
    const updatedTrack = { ...track, queueEntryId: entryId };
    const updatedQueue = queue.map((t) =>
      t.queueEntryId === entryId ? updatedTrack : t
    );
    const updatedOriginalQueue = originalQueue.map((t) =>
      t.queueEntryId === entryId ? updatedTrack : t
    );
    set({
      currentTrack: updatedTrack,
      queue: updatedQueue,
      originalQueue: updatedOriginalQueue,
    });
  },

  setQueue: (tracks, startIndex = 0) => {
    // Shuffle is a user mode: keep it on when a new list starts playing.
    if (!tracks || tracks.length === 0) {
      set({ queue: [], originalQueue: [], currentIndex: -1, currentTrack: null });
      return;
    }

    const queueTracks = tracks.map(createQueueEntry);
    const safeIndex = Math.max(0, Math.min(startIndex, queueTracks.length - 1));
    const startTrack = queueTracks[safeIndex];
    if (get().isShuffled) {
      const others = shuffleInPlace(queueTracks.filter((_, index) => index !== safeIndex));
      set({
        queue: [startTrack, ...others],
        originalQueue: queueTracks,
        currentIndex: 0,
        currentTrack: startTrack,
      });
      return;
    }
    set({
      queue: queueTracks,
      originalQueue: [...queueTracks],
      currentIndex: safeIndex,
      currentTrack: startTrack,
    });
  },

  addToQueue: (track) => {
    const { queue, originalQueue, currentIndex } = get();
    const queueEntry = createQueueEntry(track);
    const newQueue = [...queue, queueEntry];
    const newOrig = [...originalQueue, queueEntry];

    if (currentIndex === -1) {
      // The queue may still hold tracks after playback stopped at its end.
      set({
        queue: newQueue,
        originalQueue: newOrig,
        currentIndex: queue.length,
        currentTrack: queueEntry,
      });
    } else {
      set({ queue: newQueue, originalQueue: newOrig });
    }
  },

  addTracksToQueue: (tracks) => {
    const { queue, originalQueue, currentIndex } = get();
    const queueEntries = tracks.map(createQueueEntry);
    const newQueue = [...queue, ...queueEntries];
    const newOrig = [...originalQueue, ...queueEntries];

    if (currentIndex === -1 && tracks.length > 0) {
      set({
        queue: newQueue,
        originalQueue: newOrig,
        currentIndex: queue.length,
        currentTrack: queueEntries[0],
      });
    } else {
      set({ queue: newQueue, originalQueue: newOrig });
    }
  },

  removeFromQueue: (index) => {
    const { queue, originalQueue, currentIndex } = get();
    if (index < 0 || index >= queue.length) return { wasCurrent: false, currentTrack: get().currentTrack };

    const removed = queue[index];
    const occurrence = queue.slice(0, index + 1).filter((t) => t.id === removed.id).length - 1;
    const newQueue = queue.filter((_, i) => i !== index);
    let originalOccurrence = -1;
    let seen = 0;
    for (let i = 0; i < originalQueue.length; i++) {
      if (removed.queueEntryId && originalQueue[i].queueEntryId === removed.queueEntryId) {
        originalOccurrence = i;
        break;
      }
      if (!removed.queueEntryId && originalQueue[i].id === removed.id && seen++ === occurrence) {
        originalOccurrence = i;
        break;
      }
    }
    const newOriginalQueue = originalQueue.filter((_, i) => i !== originalOccurrence);
    const wasCurrent = index === currentIndex;
    // Removing the playing track moves to the next one; if it was the last, playback stops.
    const newIndex = wasCurrent ? index : currentIndex - Number(index < currentIndex);
    const newTrack = newQueue[newIndex] || null;

    set({ queue: newQueue, originalQueue: newOriginalQueue, currentIndex: newTrack ? newIndex : -1, currentTrack: newTrack });
    return { wasCurrent, currentTrack: wasCurrent ? newTrack : null };
  },

  removeTracksById: (trackIds) => {
    const ids = new Set(trackIds);
    if (ids.size === 0) return { wasCurrent: false, currentTrack: get().currentTrack };
    const { queue, originalQueue, currentIndex, currentTrack } = get();
    const removedBeforeCurrent = queue.slice(0, currentIndex).filter((track) => ids.has(track.id)).length;
    const wasCurrent = Boolean(currentTrack && ids.has(currentTrack.id));
    const newQueue = queue.filter((track) => !ids.has(track.id));
    const newOriginalQueue = originalQueue.filter((track) => !ids.has(track.id));
    // Same rule as removeFromQueue: no wrap back to an earlier track.
    const newIndex = currentIndex - removedBeforeCurrent;
    const nextTrack = newQueue[newIndex] || null;

    set({
      queue: newQueue,
      originalQueue: newOriginalQueue,
      currentIndex: nextTrack ? newIndex : -1,
      currentTrack: nextTrack,
      isShuffled: get().isShuffled,
    });
    return { wasCurrent, currentTrack: wasCurrent ? nextTrack : null };
  },

  clearQueue: () => {
    const currentTrack = get().currentTrack;
    set({ queue: [], originalQueue: [], currentIndex: -1, currentTrack: null });
    return currentTrack;
  },

  setCurrentIndex: (index, automatic = false) => {
    const { queue } = get();
    if (index >= 0 && index < queue.length) {
      set({ currentIndex: index, currentTrack: queue[index], selectionVersion: get().selectionVersion + Number(!automatic) });
    }
  },

  nextTrack: (automatic = false) => {
    const { queue, currentIndex } = get();
    if (queue.length === 0) return null;

    if (currentIndex + 1 < queue.length) {
      const nextIdx = currentIndex + 1;
      const track = queue[nextIdx];
      set({ currentIndex: nextIdx, currentTrack: track, selectionVersion: get().selectionVersion + Number(!automatic) });
      return track;
    }
    return null;
  },

  prevTrack: () => {
    const { queue, currentIndex } = get();
    if (queue.length === 0) return null;

    if (currentIndex > 0) {
      const prevIdx = currentIndex - 1;
      const track = queue[prevIdx];
      set({ currentIndex: prevIdx, currentTrack: track, selectionVersion: get().selectionVersion + 1 });
      return track;
    }
    return null;
  },

  toggleShuffle: () => {
    const { queue, originalQueue, isShuffled, currentTrack } = get();
    const nextState = !isShuffled;

    if (nextState) {
      // Shuffle list while keeping current track as first
      const otherTracks = shuffleInPlace(queue.filter((_, index) => index !== get().currentIndex));
      const shuffled = currentTrack ? [currentTrack, ...otherTracks] : otherTracks;
      set({
        queue: shuffled,
        isShuffled: true,
        currentIndex: currentTrack ? 0 : -1,
      });
    } else {
      // Restore original order
      const origIndex = originalQueue.findIndex((t) =>
        currentTrack?.queueEntryId
          ? t.queueEntryId === currentTrack.queueEntryId
          : t.id === currentTrack?.id
      );
      set({
        queue: [...originalQueue],
        isShuffled: false,
        currentIndex: origIndex,
        currentTrack: origIndex >= 0 ? originalQueue[origIndex] : null,
      });
    }

    return nextState;
  },
}));
