import type { Track } from '../types';

export class MediaSessionService {
  /** `artworkUrl` overrides track.coverUrl (stored covers are resolved by the caller). */
  public static updateMetadata(track: Track | null, artworkUrl?: string): void {
    if (!('mediaSession' in navigator) || !track) return;

    const artwork: MediaImage[] = [];
    const src = artworkUrl || (track.coverUrl?.startsWith('blob:') ? '' : track.coverUrl);
    if (src) {
      // No `type`: stored covers may be PNG/WebP, and a wrong type can make the OS skip the image.
      artwork.push({ src, sizes: '512x512' });
    }

    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork,
    });
  }

  public static setPlaybackState(state: 'none' | 'paused' | 'playing'): void {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = state;
  }

  public static setupHandlers(actions: {
    onPlay: () => void;
    onPause: () => void;
    onNext: () => void;
    onPrev: () => void;
    /** Jump to a position (seconds from the start). */
    onSeek: (seconds: number) => void;
    /** Move by an offset (seconds, negative = back). */
    onSeekBy: (seconds: number) => void;
  }): void {
    if (!('mediaSession' in navigator)) return;

    try {
      navigator.mediaSession.setActionHandler('play', actions.onPlay);
      navigator.mediaSession.setActionHandler('pause', actions.onPause);
      navigator.mediaSession.setActionHandler('previoustrack', actions.onPrev);
      navigator.mediaSession.setActionHandler('nexttrack', actions.onNext);
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          actions.onSeek(details.seekTime);
        }
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        actions.onSeekBy(-(details.seekOffset || 10));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        actions.onSeekBy(details.seekOffset || 10);
      });
    } catch (err) {
      console.warn('Error setting MediaSession handlers:', err);
    }
  }

  public static updatePositionState(duration: number, playbackRate = 1.0, position = 0): void {
    if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return;
    if (duration > 0 && position <= duration) {
      try {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate,
          position,
        });
      } catch (err) {
        // Ignored if called during transition
      }
    }
  }
}
