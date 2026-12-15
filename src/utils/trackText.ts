import type { Track } from '../types';

// Tags read with the wrong text encoding can come back as nothing but control, zero-width or
// replacement characters: the field is "set" but draws as blank. Strip those before showing it.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufffd]/g;

export function visibleText(value?: string | null): string {
  return (value ?? '').replace(INVISIBLE, '').trim();
}

function fileStem(name?: string): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  return visibleText(base.replace(/\.[^.]+$/, ''));
}

/** The title to show: the tag if it has visible text, else the file name, else a placeholder. */
export function trackDisplayTitle(track: Pick<Track, 'title' | 'fileName' | 'path'>): string {
  return visibleText(track.title) || fileStem(track.fileName) || fileStem(track.path) || 'Bài hát không tên';
}

export function trackDisplayArtist(track: Pick<Track, 'artist'>): string {
  return visibleText(track.artist) || 'Không rõ nghệ sĩ';
}
