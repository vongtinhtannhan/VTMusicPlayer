import type { LyricLine, LyricsData } from '../types';
import { parseLrc } from './lyrics/parsers';

// A search hit whose length differs by more than this is another recording.
const LENGTH_SLACK_SECONDS = 3;

export class LRCLibService {
  private static BASE_URL = 'https://lrclib.net/api';

  /** LRC lines, with word timing when the file uses enhanced <mm:ss.xx> tags. */
  public static parseLRC(lrcText: string): LyricLine[] {
    return parseLrc(lrcText);
  }

  public static async fetchLyrics(
    trackName: string,
    artistName: string,
    albumName?: string,
    duration?: number
  ): Promise<LyricsData | null> {
    try {
      const params = new URLSearchParams();
      params.append('track_name', trackName.trim());
      params.append('artist_name', artistName.trim());
      if (albumName && albumName.trim() && albumName !== 'Unknown Album') {
        params.append('album_name', albumName.trim());
      }
      if (duration && duration > 0) {
        params.append('duration', Math.round(duration).toString());
      }

      const exactRes = await fetch(`${this.BASE_URL}/get?${params.toString()}`);
      if (exactRes.ok) {
        const data = await exactRes.json();
        return this.formatLyricsData(data);
      }

      const searchQuery = `${trackName} ${artistName}`.trim();
      const searchRes = await fetch(`${this.BASE_URL}/search?q=${encodeURIComponent(searchQuery)}`);
      if (searchRes.ok) {
        const results = await searchRes.json();
        if (Array.isArray(results) && results.length > 0) {
          // Only hits of the right length are the same recording (a live or radio edit
          // would be out of sync); synced lyrics first.
          const matching = duration && duration > 0
            ? results.filter((r) => typeof r.duration === 'number' && Math.abs(r.duration - duration) <= LENGTH_SLACK_SECONDS)
            : results;
          const best = matching.find((r) => r.syncedLyrics) || matching[0];
          if (best) return this.formatLyricsData(best);
        }
      }

      return null;
    } catch (err) {
      console.warn('LRCLIB fetch error:', err);
      return null;
    }
  }

  private static formatLyricsData(data: Record<string, unknown>): LyricsData {
    const syncedLyrics = (data.syncedLyrics as string) || '';
    const plainLyrics = (data.plainLyrics as string) || '';
    const parsedLines = syncedLyrics ? this.parseLRC(syncedLyrics) : [];

    return {
      id: data.id as number,
      trackName: (data.trackName as string) || '',
      artistName: (data.artistName as string) || '',
      albumName: (data.albumName as string) || '',
      duration: (data.duration as number) || 0,
      instrumental: Boolean(data.instrumental),
      plainLyrics,
      syncedLyrics,
      parsedLines,
    };
  }

  public static findActiveLineIndex(lines: LyricLine[], currentTime: number): number {
    if (!lines || lines.length === 0) return -1;
    if (currentTime < lines[0].time) return -1;

    let low = 0;
    let high = lines.length - 1;
    let candidate = 0;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (lines[mid].time <= currentTime) {
        candidate = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    return candidate;
  }
}
