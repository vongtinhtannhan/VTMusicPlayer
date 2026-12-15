// "Find info online" for the tag editor: the title, artist and album as typed go to iTunes,
// Deezer and MusicBrainz at once; results whose length matches the track come first. Nothing is
// saved until the user presses Save. Covers come from the catalogues' own image servers and the
// Cover Art Archive only.

const TIMEOUT_MS = 8000;
const LENGTH_SLACK_SECONDS = 3;

export type MetadataSource = 'iTunes' | 'Deezer' | 'MusicBrainz';

export interface MetadataCandidate {
  source: MetadataSource;
  title: string;
  artist: string;
  album?: string;
  year?: number;
  trackNumber?: number;
  genre?: string;
  /** Seconds. */
  duration?: number;
  cover?: string;
}

export interface MetadataQuery {
  title: string;
  artist: string;
  album?: string;
  /** The track's own length, to rank matching recordings first. */
  duration?: number;
}

const yearOf = (date: unknown) => {
  const year = typeof date === 'string' ? Number(date.slice(0, 4)) : NaN;
  return year > 1000 && year < 3000 ? year : undefined;
};
const positive = (value: unknown) => (typeof value === 'number' && value > 0 ? value : undefined);

async function getJson(url: string, retryBusy = false): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), credentials: 'omit', referrerPolicy: 'no-referrer' });
  // MusicBrainz answers 503 when callers go over about one request a second; it asks
  // clients to wait and try again.
  if (response.status === 503 && retryBusy) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return getJson(url, false);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

interface ItunesSong {
  trackName?: string; artistName?: string; collectionName?: string; releaseDate?: string;
  trackNumber?: number; primaryGenreName?: string; trackTimeMillis?: number; artworkUrl100?: string;
}

export function readItunes(reply: unknown): MetadataCandidate[] {
  const results = (reply as { results?: ItunesSong[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  return results.filter((r) => r.trackName).map((r) => ({
    source: 'iTunes' as const,
    title: r.trackName!,
    artist: r.artistName ?? '',
    album: r.collectionName,
    year: yearOf(r.releaseDate),
    trackNumber: positive(r.trackNumber),
    genre: r.primaryGenreName,
    duration: r.trackTimeMillis ? r.trackTimeMillis / 1000 : undefined,
    // The same artwork at 1000 px instead of the 100 px thumbnail.
    cover: r.artworkUrl100?.startsWith('https://') ? r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/1000x1000bb.') : undefined,
  }));
}

interface MbRecording {
  title?: string;
  length?: number;
  'artist-credit'?: { name?: string; joinphrase?: string }[];
  releases?: { id?: string; title?: string; date?: string; media?: { track?: { number?: string }[] }[] }[];
  tags?: { name?: string; count?: number }[];
}

export function readMusicBrainz(reply: unknown): MetadataCandidate[] {
  const recordings = (reply as { recordings?: MbRecording[] } | null)?.recordings;
  if (!Array.isArray(recordings)) return [];
  return recordings.filter((r) => r.title).map((r) => {
    const release = r.releases?.[0];
    const artist = (r['artist-credit'] ?? []).map((c) => `${c.name ?? ''}${c.joinphrase ?? ''}`).join('').trim();
    const number = Number(release?.media?.[0]?.track?.[0]?.number);
    const tag = [...(r.tags ?? [])].sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0]?.name;
    const releaseId = release?.id && /^[0-9a-f-]{36}$/i.test(release.id) ? release.id : null;
    return {
      source: 'MusicBrainz' as const,
      title: r.title!,
      artist,
      album: release?.title,
      year: yearOf(release?.date),
      trackNumber: number > 0 ? number : undefined,
      genre: tag ? tag.replace(/\b\w/g, (c) => c.toUpperCase()) : undefined,
      duration: r.length ? r.length / 1000 : undefined,
      cover: releaseId ? `https://coverartarchive.org/release/${releaseId}/front-500` : undefined,
    };
  });
}

const mbQuote = (value: string) => `"${value.replace(/["\\]/g, ' ').trim()}"`;

async function searchItunes(q: MetadataQuery): Promise<MetadataCandidate[]> {
  const term = [q.artist, q.title].filter(Boolean).join(' ');
  return readItunes(await getJson(`https://itunes.apple.com/search?${new URLSearchParams({ term, entity: 'song', limit: '8' })}`));
}

async function searchMusicBrainz(q: MetadataQuery): Promise<MetadataCandidate[]> {
  const parts = [`recording:${mbQuote(q.title)}`];
  if (q.artist) parts.push(`artist:${mbQuote(q.artist)}`);
  if (q.album) parts.push(`release:${mbQuote(q.album)}`);
  const params = new URLSearchParams({ query: parts.join(' AND '), fmt: 'json', limit: '8' });
  return readMusicBrainz(await getJson(`https://musicbrainz.org/ws/2/recording?${params}`, true));
}

async function searchDeezer(q: MetadataQuery): Promise<MetadataCandidate[]> {
  const search = window.electronAPI?.searchDeezerTracks;
  if (!search) return [];
  const rows = await search([q.artist, q.title].filter(Boolean).join(' '));
  return rows.filter((row) => row.title).map((row) => ({
    source: 'Deezer' as const,
    title: row.title,
    artist: row.artist,
    album: row.album || undefined,
    duration: row.duration || undefined,
    cover: row.cover || undefined,
  }));
}

/** Candidates whose length is within a few seconds of the track first, then in source order. */
export function rankCandidates(candidates: MetadataCandidate[], duration?: number): MetadataCandidate[] {
  const matches = (c: MetadataCandidate) =>
    duration && c.duration ? Math.abs(c.duration - duration) <= LENGTH_SLACK_SECONDS : false;
  return candidates
    .map((candidate, index) => ({ candidate, index, match: matches(candidate) }))
    .sort((a, b) => Number(b.match) - Number(a.match) || a.index - b.index)
    .map(({ candidate }) => candidate);
}

export const lengthMatches = (candidate: MetadataCandidate, duration?: number) =>
  Boolean(duration && candidate.duration && Math.abs(candidate.duration - duration) <= LENGTH_SLACK_SECONDS);

export async function findTrackInfo(q: MetadataQuery): Promise<{ candidates: MetadataCandidate[]; failed: MetadataSource[] }> {
  if (!q.title.trim()) return { candidates: [], failed: [] };
  const sources: [MetadataSource, Promise<MetadataCandidate[]>][] = [
    ['iTunes', searchItunes(q)],
    ['Deezer', searchDeezer(q)],
    ['MusicBrainz', searchMusicBrainz(q)],
  ];
  const settled = await Promise.allSettled(sources.map(([, promise]) => promise));
  const failed = sources.filter((_, i) => settled[i].status === 'rejected').map(([name]) => name);
  const all = settled.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
  return { candidates: rankCandidates(all, q.duration), failed };
}
