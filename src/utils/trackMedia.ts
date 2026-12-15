import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { Track } from '../types';
import { useSubsonicStore } from '../stores/useSubsonicStore';
import { CoverStore, type CoverVariant } from '../services/coverStore';

/** Anything that can carry cover art: a Track, or a stats entry. */
export type CoverSource = Pick<Track, 'id'> & Partial<Pick<Track, 'source' | 'coverUrl' | 'coverId' | 'coverArtId'>>;

const variantFor = (size: number): CoverVariant => (size <= 200 ? 'thumb' : 'full');

/** A usable direct URL (remote, legacy data URL, Subsonic), or '' if the cover lives in CoverStore. */
function directCoverUrl(track: CoverSource, size: number): string {
  if (track.source === 'subsonic') {
    const coverId = track.coverArtId || (track.id.startsWith('subsonic_v2:')
      ? decodeURIComponent(track.id.split(':').at(-1) || '') : track.id.replace(/^subsonic_/, ''));
    return useSubsonicStore.getState().getCoverArtUrl(coverId, size, track.id) || '';
  }
  // blob: URLs from older versions die on restart; never use them.
  return track.coverUrl && !track.coverUrl.startsWith('blob:') ? track.coverUrl : '';
}

function storedCoverId(track?: CoverSource | null): string | undefined {
  if (!track || track.source === 'subsonic' || directCoverUrl(track, 0)) return undefined;
  return track.coverId || undefined;
}

export function hasTrackCover(track?: CoverSource | null): boolean {
  return Boolean(track && (track.source === 'subsonic' || directCoverUrl(track, 0) || track.coverId));
}

/**
 * Synchronous best effort: returns the URL if it is direct or already cached.
 * Prefer useTrackCoverUrl in components so they re-render once it loads.
 */
export function getTrackCoverUrl(track?: CoverSource | null, size = 500): string {
  if (!track) return '';
  const coverId = storedCoverId(track);
  if (!coverId) return directCoverUrl(track, size);
  const variant = variantFor(size);
  const cached = CoverStore.peek(coverId, variant);
  if (!cached) void CoverStore.load(coverId, variant);
  return cached;
}

/** Async variant for non-React consumers (media session, colour extraction). */
export async function resolveTrackCoverUrl(track?: CoverSource | null, size = 500): Promise<string> {
  if (!track) return '';
  const coverId = storedCoverId(track);
  return coverId ? CoverStore.load(coverId, variantFor(size)) : directCoverUrl(track, size);
}

export function useTrackCoverUrl(track?: CoverSource | null, size = 500, visible = true): string {
  const coverId = storedCoverId(track);
  const activeId = visible ? coverId : undefined;
  const variant = variantFor(size);
  const subscribe = useCallback((listener: () => void) =>
    activeId ? CoverStore.subscribe(activeId, variant, listener) : () => {}, [activeId, variant]);
  const cached = useSyncExternalStore(
    subscribe,
    () => (activeId ? CoverStore.peek(activeId, variant) : ''),
  );
  useEffect(() => {
    if (activeId) void CoverStore.load(activeId, variant);
  }, [activeId, variant]);
  if (!track) return '';
  return coverId ? cached : directCoverUrl(track, size);
}
