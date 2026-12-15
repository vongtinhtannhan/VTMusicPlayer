import type { Track } from '../types';

/** Why a transition stays a plain cut/gapless join instead of crossfading. */
export type CrossfadeSkip = 'off' | 'same-track' | 'stream' | 'same-album' | 'unknown-length';

export type CrossfadeDecision =
  | { ok: true; seconds: number }
  | { ok: false; reason: CrossfadeSkip };

export const CROSSFADE_SKIP_LABELS: Record<CrossfadeSkip, string> = {
  off: 'Crossfade đang tắt',
  'same-track': 'Bỏ qua crossfade: lặp lại cùng một bài',
  stream: 'Bỏ qua crossfade: radio/podcast',
  'same-album': 'Bỏ qua crossfade: bài liền nhau cùng album',
  'unknown-length': 'Bỏ qua crossfade: không rõ thời lượng',
};

const normalize = (value: string | undefined) => (value ?? '').trim().toLocaleLowerCase();

/**
 * Two tracks that play on from one another on the same album: the album was mastered to be
 * heard without a fade between them (live albums, continuous mixes, classical movements).
 * When both carry a track number, only the following number counts as "on from".
 */
export function isSameAlbumSequence(outgoing: Track, incoming: Track): boolean {
  const album = normalize(outgoing.album);
  if (!album || album !== normalize(incoming.album)) return false;
  if (normalize(outgoing.artist) !== normalize(incoming.artist)) return false;
  const a = outgoing.trackNumber;
  const b = incoming.trackNumber;
  if (a && b) return b === a + 1;
  return true;
}

/**
 * The fade length for going from `outgoing` into `incoming`, or why it is skipped.
 * The length is capped at half the shorter track so a short track is never all fade.
 */
export function decideCrossfade(
  outgoing: Track,
  incoming: Track,
  seconds: number,
  outgoingDuration = outgoing.duration,
): CrossfadeDecision {
  if (!(seconds > 0)) return { ok: false, reason: 'off' };
  if (outgoing.id === incoming.id) return { ok: false, reason: 'same-track' };
  if (outgoing.source === 'radio' || incoming.source === 'radio' ||
      outgoing.source === 'podcast' || incoming.source === 'podcast') {
    return { ok: false, reason: 'stream' };
  }
  if (isSameAlbumSequence(outgoing, incoming)) return { ok: false, reason: 'same-album' };
  const shortest = Math.min(outgoingDuration, incoming.duration);
  if (!Number.isFinite(shortest) || shortest <= 0) return { ok: false, reason: 'unknown-length' };
  const length = Math.min(seconds, shortest / 2);
  return length > 0 ? { ok: true, seconds: length } : { ok: false, reason: 'unknown-length' };
}

/**
 * Equal-power gain curves: out = cos(t·π/2), in = sin(t·π/2), so out² + in² = 1 and two
 * uncorrelated songs keep a constant loudness through the fade instead of dipping in the middle.
 */
export function equalPowerCurves(points = 256): { fadeOut: Float32Array<ArrayBuffer>; fadeIn: Float32Array<ArrayBuffer> } {
  const n = Math.max(2, Math.floor(points));
  const fadeOut = new Float32Array(n);
  const fadeIn = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    fadeOut[i] = Math.cos((t * Math.PI) / 2);
    fadeIn[i] = Math.sin((t * Math.PI) / 2);
  }
  fadeOut[n - 1] = 0;
  fadeIn[n - 1] = 1;
  return { fadeOut, fadeIn };
}
