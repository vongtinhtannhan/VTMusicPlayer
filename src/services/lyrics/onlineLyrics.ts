// Online lyrics from several services. Each is asked with the track's title, artist, album and
// length only; any failure (offline, timeout, odd reply) counts as "not found".
//
// LRCLIB and BetterLyrics are asked together: BetterLyrics' Apple-style TTML often has word
// timing, which wins when its length matches the track; otherwise LRCLIB's synced lyrics are
// used. Only when neither has synced lyrics are LyricsPlus and Kugou asked (Kugou goes through
// the desktop app's main process, since it blocks browser requests).

import type { LyricLine, LyricsData, Track } from '../../types';
import { LRCLibService } from '../lrclibService';
import { parseLrc, parseTtml } from './parsers';

const TIMEOUT_MS = 8000;
const LENGTH_SLACK_SECONDS = 3;
const BETTER_LYRICS = 'https://lyrics-api.boidu.dev/getLyrics';
const LYRICS_PLUS = [
  'https://lyricsplus.binimum.org/v2/lyrics/get',
  'https://lyricsplus.prjktla.my.id/v2/lyrics/get',
];

type Source = NonNullable<LyricsData['source']>;

const isSynced = (data: LyricsData | null): data is LyricsData => Boolean(data?.parsedLines.length);
export const hasWordTiming = (data: LyricsData | null) => Boolean(data?.parsedLines.some((line) => line.words?.length));

function lyricsData(track: Track, source: Source, lines: LyricLine[], plain = ''): LyricsData | null {
  if (!lines.length && !plain.trim()) return null;
  return {
    trackName: track.title,
    artistName: track.artist,
    albumName: track.album,
    duration: track.duration,
    instrumental: false,
    plainLyrics: plain || lines.map((line) => line.text).join('\n'),
    syncedLyrics: '',
    parsedLines: lines,
    source,
  };
}

async function getJson(url: string, params: Record<string, string>): Promise<unknown | null> {
  const query = new URLSearchParams(params).toString();
  const response = await fetch(`${url}?${query}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

const albumParam = (track: Track) =>
  track.album && track.album.trim() && track.album !== 'Unknown Album' ? track.album.trim() : '';

export async function fetchBetterLyrics(track: Track): Promise<LyricsData | null> {
  if (!track.artist) return null;
  // Without an API key BetterLyrics only answers queries it has cached (401 otherwise, read as
  // "not found"); title + artist + length is the form most often cached, so the album is left out.
  const params: Record<string, string> = { s: track.title, a: track.artist, d: String(Math.round(track.duration || 0)) };
  const reply = await getJson(BETTER_LYRICS, params) as { ttml?: unknown } | null;
  if (typeof reply?.ttml !== 'string' || !reply.ttml) return null;
  const { lines, durationSecs } = parseTtml(reply.ttml);
  // TTML says how long the timed recording is: another edit of the song would be out of sync.
  if (durationSecs && track.duration > 0 && Math.abs(durationSecs - track.duration) > LENGTH_SLACK_SECONDS) return null;
  return lyricsData(track, 'betterlyrics', lines);
}

interface LyricsPlusItem {
  time?: number;
  duration?: number;
  text?: string;
  syllabus?: { time?: number; duration?: number; text?: string }[];
}

/** LyricsPlus lines (times in ms); `syllabus` items, when present, are timed words. */
export function readLyricsPlus(reply: unknown, track: Track): LyricsData | null {
  const items = (reply as { lyrics?: LyricsPlusItem[] } | null)?.lyrics;
  if (!Array.isArray(items) || items.length === 0) return null;
  const texts = items.map((item) => (item.text ?? '').trim());
  if (items.every((item) => !item.time)) return lyricsData(track, 'lyricsplus', [], texts.join('\n'));
  const lines: LyricLine[] = items.map((item, i) => {
    const syllables = Array.isArray(item.syllabus) ? item.syllabus.filter((s) => typeof s.time === 'number' && s.text) : [];
    const words = syllables.map((s) => ({
      text: s.text!.trim(),
      time: s.time! / 1000,
      end: (s.time! + (s.duration ?? 0)) / 1000,
      space: /\s$/.test(s.text!),
    })).filter((word) => word.text);
    if (words.length) words[words.length - 1].space = false;
    return {
      time: (item.time ?? 0) / 1000,
      text: words.length ? words.map((w, j) => w.text + (w.space && j < words.length - 1 ? ' ' : '')).join('') : texts[i] || '♪',
      ...(item.duration ? { duration: item.duration / 1000 } : {}),
      ...(words.length ? { words } : {}),
    };
  }).sort((a, b) => a.time - b.time);
  return lyricsData(track, 'lyricsplus', lines);
}

export async function fetchLyricsPlus(track: Track): Promise<LyricsData | null> {
  if (!track.artist) return null;
  const params: Record<string, string> = { title: track.title, artist: track.artist, duration: String(Math.round(track.duration || 0)) };
  const album = albumParam(track);
  if (album) params.album = album;
  // Two mirrors of one service: the second only when the first fails.
  let lastError: unknown = null;
  for (const base of LYRICS_PLUS) {
    try {
      return readLyricsPlus(await getJson(base, params), track);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * Kugou opens with a "Title - Artist" line and "Lyrics by: …" credits; they are not lyrics, so
 * the leading run of them is dropped.
 */
export function dropKugouCredits(lines: LyricLine[], title: string): LyricLine[] {
  const lower = title.toLocaleLowerCase();
  let lead = 0;
  while (lead < lines.length) {
    const text = lines[lead].text.toLocaleLowerCase();
    if (text === '♪' || text.includes(':') || text.includes('：') || text.startsWith(`${lower} - `)) lead++;
    else break;
  }
  return lead < lines.length ? lines.slice(lead) : lines;
}

export async function fetchKugou(track: Track): Promise<LyricsData | null> {
  const fetchKugouLyrics = window.electronAPI?.fetchKugouLyrics;
  if (!fetchKugouLyrics) return null;
  const text = await fetchKugouLyrics({ title: track.title, artist: track.artist, durationMs: Math.round((track.duration || 0) * 1000) });
  if (!text) return null;
  return lyricsData(track, 'kugou', dropKugouCredits(parseLrc(text), track.title));
}

const quietly = (promise: Promise<LyricsData | null>, service: string) =>
  promise.catch((error: unknown) => {
    console.warn(`Lyrics from ${service}:`, error);
    return null;
  });

/**
 * The best lyrics online for `track`. With `fallbacks` off only LRCLIB is asked (as before).
 */
export async function findOnlineLyrics(track: Track, fallbacks: boolean): Promise<LyricsData | null> {
  const lrclib = quietly(
    LRCLibService.fetchLyrics(track.title, track.artist, track.album, track.duration).then((data) => {
      if (data) data.source = 'lrclib';
      return data;
    }),
    'LRCLIB',
  );
  if (!fallbacks) return lrclib;

  const [fromLrclib, fromBetter] = await Promise.all([lrclib, quietly(fetchBetterLyrics(track), 'BetterLyrics')]);
  if (fromLrclib?.instrumental) return fromLrclib;
  if (hasWordTiming(fromBetter)) return fromBetter;
  if (isSynced(fromLrclib)) return fromLrclib;
  if (isSynced(fromBetter)) return fromBetter;

  const others = await Promise.all([
    quietly(fetchLyricsPlus(track), 'LyricsPlus'),
    quietly(fetchKugou(track), 'Kugou'),
  ]);
  return others.find(isSynced) ?? fromLrclib ?? fromBetter ?? others.find(Boolean) ?? null;
}
