// Lyrics formats: LRC (with enhanced per-word <mm:ss.xx> tags) and TTML (Apple-style, with a
// <span begin end> per word or syllable). Both produce lines that may carry word timing.

import type { LyricLine, LyricWord } from '../../types';

const LINE_TAG = /\[(\d{1,3}):(\d{2})(?:[.,:](\d{1,3}))?\]/g;
const WORD_TAG = /<(\d{1,3}):(\d{2})(?:[.,:](\d{1,3}))?>/g;

const tagSeconds = (m: string, s: string, frac?: string) =>
  Number(m) * 60 + Number(s) + (frac ? Number(frac) / 10 ** frac.length : 0);

/** Line durations from the following line (the last one gets 4 s), clamped to 0.5–12 s. */
function withDurations(lines: LyricLine[]): LyricLine[] {
  lines.sort((a, b) => a.time - b.time);
  return lines.map((line, i) => {
    const next = lines[i + 1];
    const fromWords = line.words?.length ? line.words[line.words.length - 1].end - line.time : 0;
    const gap = next ? next.time - line.time : Math.max(4, fromWords);
    const duration = line.duration ?? Math.max(0.5, Math.min(12, gap));
    if (!line.words?.length) return { ...line, duration };
    // A word without an end runs to the next word, else to the end of the line.
    const words = line.words.map((word, w) => {
      const end = word.end > word.time ? word.end
        : line.words![w + 1]?.time ?? line.time + duration;
      return { ...word, end };
    });
    return { ...line, duration, words };
  });
}

/** Words of an enhanced LRC line body ("<00:12.00>The <00:12.20>club"), or none. */
function lrcWords(body: string, lineTime: number): LyricWord[] | undefined {
  const tags = [...body.matchAll(WORD_TAG)];
  if (tags.length === 0) return undefined;
  const words: LyricWord[] = [];
  const push = (raw: string, time: number) => {
    const text = raw.trim();
    if (!text) return;
    words.push({ text, time, end: 0, space: /\s$/.test(raw) });
  };
  // Text before the first tag starts with the line (the "A2" variant).
  push(body.slice(0, tags[0].index), lineTime);
  tags.forEach((tag, i) => {
    const start = tag.index! + tag[0].length;
    const stop = i + 1 < tags.length ? tags[i + 1].index! : body.length;
    push(body.slice(start, stop), tagSeconds(tag[1], tag[2], tag[3]));
  });
  for (let i = 0; i < words.length; i++) words[i].end = words[i + 1]?.time ?? 0;
  if (words.length) words[words.length - 1].space = false;
  return words.length ? words : undefined;
}

export const joinWords = (words: readonly LyricWord[]) =>
  words.map((word, i) => word.text + (word.space && i < words.length - 1 ? ' ' : '')).join('');

/** Seconds that `[offset:±ms]` moves the lyrics earlier (negative = later). */
function lrcOffset(text: string): number {
  const tag = /^\s*\[offset:\s*([+-]?\d+)\s*\]/im.exec(text);
  return tag ? Number(tag[1]) / 1000 : 0;
}

export function parseLrc(text: string): LyricLine[] {
  if (!text) return [];
  const offset = lrcOffset(text);
  const shift = (time: number) => Math.max(0, time - offset);
  const lines: LyricLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^\[(ti|ar|al|by|offset|length|re|ve|au|la|id|#):/i.test(line)) continue;
    const stamps = [...line.matchAll(LINE_TAG)];
    if (stamps.length === 0) continue;
    const body = line.replace(LINE_TAG, '');
    for (const stamp of stamps) {
      const time = tagSeconds(stamp[1], stamp[2], stamp[3]);
      // Word timing only makes sense for a line that is sung once.
      const words = stamps.length === 1 ? lrcWords(body, time) : undefined;
      const plain = body.replace(WORD_TAG, '').replace(/\s+/g, ' ').trim();
      if (offset && words) {
        for (const word of words) { word.time = shift(word.time); word.end = word.end && shift(word.end); }
      }
      lines.push({ time: shift(time), text: words ? joinWords(words) : plain || '♪', ...(words ? { words } : {}) });
    }
  }
  return withDurations(lines);
}

/** TTML clock values: "1:02.345", "62.345", "00:01:02.345", "62.3s", "62345ms". */
export function ttmlSeconds(value: string | undefined): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/ms$/.test(v)) return Number(v.slice(0, -2)) / 1000;
  if (/s$/.test(v)) return Number(v.slice(0, -1));
  const parts = v.split(':').map(Number);
  if (parts.some((p) => !Number.isFinite(p))) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code: string) => {
  if (code[0] === '#') {
    const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : all;
  }
  return ENTITIES[code.toLowerCase()] ?? all;
});

const attr = (attrs: string, name: string) => {
  const match = new RegExp(`(?:^|\\s)${name.replace(':', '\\:')}\\s*=\\s*"([^"]*)"`).exec(attrs);
  return match ? match[1] : undefined;
};

export interface TtmlLyrics {
  lines: LyricLine[];
  /** Length of the timed text (`<body dur>`), when given. */
  durationSecs: number | null;
}

/**
 * Lines of a TTML document. Background vocals (ttm:role="x-bg") are left out so the main
 * line reads cleanly; spans next to each other with no whitespace between are syllables of one word.
 */
export function parseTtml(xml: string): TtmlLyrics {
  const body = /<body\b([^>]*)>/.exec(xml);
  const durationSecs = body ? ttmlSeconds(attr(body[1], 'dur')) : null;
  const lines: LyricLine[] = [];
  for (const p of xml.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)) {
    const begin = ttmlSeconds(attr(p[1], 'begin'));
    const end = ttmlSeconds(attr(p[1], 'end'));
    if (begin === null) continue;
    const words: LyricWord[] = [];
    let plain = '';
    const stack: { timed: boolean; background: boolean }[] = [];
    for (const token of p[2].matchAll(/<(\/?)([\w:]+)([^>]*?)(\/?)>|([^<]+)/g)) {
      const [, closing, tag, attrs, selfClosing, text] = token;
      const inBackground = stack.some((s) => s.background);
      if (text !== undefined) {
        const decoded = decode(text);
        if (inBackground) continue;
        plain += decoded;
        const top = stack[stack.length - 1];
        if (top?.timed && decoded.trim()) {
          const current = words[words.length - 1];
          current.text += decoded.trim();
          if (/\s$/.test(decoded)) current.space = true;
        } else if (/\s/.test(decoded) && words.length) {
          words[words.length - 1].space = true;
        }
        continue;
      }
      if (tag === 'br' || selfClosing) {
        if (tag === 'br' && words.length) words[words.length - 1].space = true;
        continue;
      }
      if (tag !== 'span') continue;
      if (closing) { stack.pop(); continue; }
      const background = attr(attrs, 'ttm:role') === 'x-bg';
      const wordBegin = ttmlSeconds(attr(attrs, 'begin'));
      const timed = wordBegin !== null && !background && !inBackground;
      if (timed) words.push({ text: '', time: wordBegin, end: ttmlSeconds(attr(attrs, 'end')) ?? 0 });
      stack.push({ timed, background });
    }
    const cleaned = words.filter((word) => word.text);
    if (cleaned.length) cleaned[cleaned.length - 1].space = false;
    const text = cleaned.length ? joinWords(cleaned) : plain.replace(/\s+/g, ' ').trim();
    lines.push({
      time: begin,
      text: text || '♪',
      ...(end !== null && end > begin ? { duration: end - begin } : {}),
      ...(cleaned.length ? { words: cleaned } : {}),
    });
  }
  return { lines: withDurations(lines), durationSecs };
}

/**
 * Karaoke fill of a line (0–100) at `time`. With word timing it follows the words: finished
 * words are full, the current one fills over its own length, and the share of each word is its
 * share of the line's characters (the fill is drawn across the text). Without it, it sweeps
 * evenly over the line's duration.
 */
export function lineProgress(line: LyricLine, time: number): number {
  const elapsed = time - line.time;
  if (elapsed <= 0) return 0;
  const words = line.words;
  if (!words?.length) {
    const duration = line.duration || 4;
    return Math.min(100, (elapsed / duration) * 100);
  }
  const total = line.text.length || 1;
  let done = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const width = word.text.length + (word.space && i < words.length - 1 ? 1 : 0);
    if (time >= word.end) { done += width; continue; }
    if (time > word.time) done += word.text.length * ((time - word.time) / Math.max(0.01, word.end - word.time));
    break;
  }
  return Math.min(100, (done / total) * 100);
}

/** How much of one word is sung at `time` (0–1). */
export function wordFill(word: LyricWord, time: number): number {
  if (time <= word.time) return 0;
  if (time >= word.end) return 1;
  return (time - word.time) / Math.max(0.01, word.end - word.time);
}

/** Playback position at which a line starts, given the "Khớp lời" offset added to the playback time. */
export function lineSeekTime(lineTime: number, offset: number): number {
  // The extra millisecond keeps rounding from landing just before the line.
  return Math.max(0, lineTime - offset + 0.001);
}
