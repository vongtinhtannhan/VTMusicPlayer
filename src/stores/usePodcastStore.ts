import { create } from 'zustand';
import { get, getMany, set, update } from 'idb-keyval';
import type { PodcastChannel, PodcastEpisode, Track } from '../types';
import { usePlayerStore } from './usePlayerStore';
import { useQueueStore } from './useQueueStore';
import { readPrefs } from './usePrefsStore';

interface PodcastState {
  channels: PodcastChannel[];
  selectedChannelId: string | null;
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;

  refreshChannel: (channelId: string) => Promise<boolean>;
  /** Re-fetch every feed. `silent` skips channels refreshed recently and never reports errors. */
  refreshAllChannels: (silent?: boolean) => Promise<void>;
  markEpisodePlayed: (episodeId: string, played: boolean) => Promise<void>;
  markChannelPlayed: (channelId: string, played: boolean) => Promise<void>;
  initPodcasts: () => Promise<void>;
  addPodcastFeed: (rssUrl: string) => Promise<boolean>;
  cancelPodcastFeed: () => void;
  removePodcastChannel: (channelId: string) => Promise<void>;
  selectChannel: (id: string) => void;
  playEpisode: (episode: PodcastEpisode) => Promise<void>;
  saveEpisodePosition: (episodeId: string, position: number, duration?: number) => Promise<void>;
}

const STORAGE_KEY_PODCASTS = 'vt_music_podcast_channels';
const STORAGE_KEY_PODCAST_POSITIONS = 'vt_music_podcast_positions';
const STORAGE_KEY_PODCAST_COMPLETED = 'vt_music_podcast_completed';
const progressKey = (id: string) => `vt_music_podcast_progress_${id}`;
interface PodcastProgress { position?: number; completed?: boolean }
let legacyProgress: Promise<{ positions: Record<string, number>; completed: Record<string, boolean> }> | undefined;

function readLegacyProgress() {
  return legacyProgress ??= Promise.all([
    get<Record<string, number>>(STORAGE_KEY_PODCAST_POSITIONS),
    get<Record<string, boolean>>(STORAGE_KEY_PODCAST_COMPLETED),
  ]).then(([positions, completed]) => ({ positions: positions || {}, completed: completed || {} }))
    .catch((error) => { legacyProgress = undefined; throw error; });
}

async function readProgress(ids: string[]): Promise<Map<string, PodcastProgress>> {
  const [rows, legacy] = await Promise.all([getMany<PodcastProgress>(ids.map(progressKey)), readLegacyProgress()]);
  return new Map(ids.map((id, i) => [id, rows[i] ?? { position: legacy.positions[id], completed: legacy.completed[id] }]));
}

async function writeProgress(id: string, change: (previous: PodcastProgress) => PodcastProgress): Promise<void> {
  const legacy = await readLegacyProgress();
  // Atomic per episode: a save and a mark-played action cannot overwrite each other's fields.
  await update<PodcastProgress>(progressKey(id), (previous) => change(previous ?? {
    position: legacy.positions[id], completed: legacy.completed[id],
  }));
}
const REFRESH_MIN_INTERVAL_MS = 30 * 60 * 1000;
const REFRESH_TIMEOUT_MS = 15_000;
const REFRESH_CONCURRENCY = 3;
let feedRequest: AbortController | null = null;
let initialization: Promise<void> | undefined;
const episodeIndexes = new WeakMap<PodcastEpisode[], Map<string, number>>();
const unplayedCounts = new WeakMap<PodcastEpisode[], number>();

export function podcastUnplayedCount(episodes: PodcastEpisode[]): number {
  let count = unplayedCounts.get(episodes);
  if (count === undefined) {
    count = episodes.reduce((sum, episode) => sum + (episode.isCompleted ? 0 : 1), 0);
    unplayedCounts.set(episodes, count);
  }
  return count;
}

function episodeIndex(episodes: PodcastEpisode[]): Map<string, number> {
  let index = episodeIndexes.get(episodes);
  if (!index) {
    index = new Map(episodes.map((episode, i) => [episode.id, i]));
    episodeIndexes.set(episodes, index);
  }
  return index;
}

function patchEpisode(channels: PodcastChannel[], id: string, patch: (episode: PodcastEpisode) => PodcastEpisode): PodcastChannel[] {
  let changed = false;
  const updated = channels.map((channel) => {
    const index = episodeIndex(channel.episodes).get(id);
    if (index === undefined) return channel;
    const next = patch(channel.episodes[index]);
    if (next === channel.episodes[index]) return channel;
    const episodes = channel.episodes.slice();
    episodes[index] = next;
    // Position/played edits cannot change IDs, so reuse the index without rescanning.
    episodeIndexes.set(episodes, episodeIndex(channel.episodes));
    const count = unplayedCounts.get(channel.episodes);
    if (count !== undefined) unplayedCounts.set(episodes, count + Number(channel.episodes[index].isCompleted) - Number(next.isCompleted));
    changed = true;
    return { ...channel, episodes };
  });
  return changed ? updated : channels;
}

function feedKey(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Đường dẫn podcast phải dùng HTTP hoặc HTTPS.');
  }
  url.hash = '';
  return url.href;
}

function parseDuration(value = ''): number {
  const parts = value.trim().split(':');
  if (parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) return 0;
  if (parts.slice(1).some((part) => Number(part) >= 60)) return 0;
  const seconds = parts.reduce((total, part) => total * 60 + Number(part), 0);
  return Number.isSafeInteger(seconds) ? seconds : 0;
}

interface ParsedFeed {
  title: string;
  author: string;
  description: string;
  coverUrl: string;
  episodes: PodcastEpisode[];
}

const FALLBACK_COVER = 'https://images.unsplash.com/photo-1478737270239-2f02b77fc618?w=400&q=80';

/** Parse an RSS document. `url` is the normalised feed address that episode ids are derived from. */
function parseFeed(xmlText: string, url: string, baseUrl: string): ParsedFeed {
  const xmlDoc = new DOMParser().parseFromString(xmlText, 'text/xml');
  const channelNode = xmlDoc.querySelector('channel');
  if (!channelNode || xmlDoc.querySelector('parsererror')) throw new Error('Định dạng RSS không hợp lệ');

  const title = channelNode.querySelector('title')?.textContent || 'Podcast không tên';
  const author = channelNode.querySelector('author')?.textContent || channelNode.querySelector('itunes\\:author')?.textContent || 'Tác giả';
  const description = channelNode.querySelector('description')?.textContent || '';
  const coverUrl =
    channelNode.querySelector('itunes\\:image')?.getAttribute('href') ||
    channelNode.querySelector('image > url')?.textContent ||
    FALLBACK_COVER;

  const episodes: PodcastEpisode[] = [];
  const episodeIds = new Set<string>();
  xmlDoc.querySelectorAll('item').forEach((item, index) => {
    const epTitle = item.querySelector('title')?.textContent || `Tập ${index + 1}`;
    const epDesc = item.querySelector('description')?.textContent || '';
    const enclosureUrl = item.querySelector('enclosure')?.getAttribute('url');
    if (!enclosureUrl) return;
    let audioUrl: string;
    try {
      audioUrl = feedKey(new URL(enclosureUrl, baseUrl || url).href);
    } catch {
      return;
    }
    const guid = item.querySelector('guid')?.textContent?.trim();
    const id = 'ep_' + JSON.stringify([url, guid ? ['guid', guid] : ['url', audioUrl]]);
    if (episodeIds.has(id)) return;
    episodeIds.add(id);
    episodes.push({
      id,
      title: epTitle,
      description: epDesc.replace(/<[^>]*>?/gm, '').slice(0, 200),
      audioUrl,
      pubDate: item.querySelector('pubDate')?.textContent || '',
      duration: parseDuration(item.querySelector('itunes\\:duration')?.textContent ?? undefined),
      channelTitle: title,
      coverUrl,
      playbackPosition: 0,
      isCompleted: false,
    });
  });
  if (!episodes.length) throw new Error('Nguồn RSS không có tập âm thanh hợp lệ.');
  return { title, author, description: description.replace(/<[^>]*>?/gm, '').slice(0, 300), coverUrl, episodes };
}

async function fetchFeed(rawUrl: string, signal: AbortSignal): Promise<ParsedFeed> {
  const url = feedKey(rawUrl);
  const res = await fetch(url, { signal }).catch((error) => {
    signal.throwIfAborted();
    throw new Error('Không thể kết nối tới nguồn RSS.', { cause: error });
  });
  if (!res.ok) throw new Error('Không thể tải luồng RSS podcast');
  const xmlText = await res.text();
  signal.throwIfAborted();
  return parseFeed(xmlText, url, res.url);
}

const DEFAULT_CHANNELS: PodcastChannel[] = [
  {
    id: 'podcast_ted',
    title: 'TED Talks Daily',
    author: 'TED',
    description: 'Every weekday, TED Talks Daily brings you the latest talks in audio. Join host and journalist Elise Hu for thought-provoking ideas on every subject imaginable.',
    coverUrl: 'https://images.unsplash.com/photo-1478737270239-2f02b77fc618?w=400&q=80',
    feedUrl: 'http://feeds.feedburner.com/tedtalks_audio',
    episodes: [
      {
        id: 'ted_ep_1',
        title: 'How AI will transform the creative industries',
        description: 'Exploring the boundary between human imagination and synthetic media.',
        audioUrl: 'https://traffic.libsyn.com/secure/tedtalksdaily/TEDTalksDaily_2026.mp3',
        pubDate: '2026-11-01',
        duration: 980,
        channelTitle: 'TED Talks Daily',
        coverUrl: 'https://images.unsplash.com/photo-1478737270239-2f02b77fc618?w=400&q=80',
        playbackPosition: 0,
        isCompleted: false,
      },
      {
        id: 'ted_ep_2',
        title: 'The future of clean energy and quantum batteries',
        description: 'New discoveries that could power civilization for generations to come.',
        audioUrl: 'https://traffic.libsyn.com/secure/tedtalksdaily/TEDTalksDaily_CleanEnergy.mp3',
        pubDate: '2026-10-28',
        duration: 1120,
        channelTitle: 'TED Talks Daily',
        coverUrl: 'https://images.unsplash.com/photo-1478737270239-2f02b77fc618?w=400&q=80',
        playbackPosition: 0,
        isCompleted: false,
      },
    ],
  },
  {
    id: 'podcast_bbc',
    title: 'BBC The English We Speak',
    author: 'BBC World Service',
    description: 'The English We Speak is your chance to catch up on the very latest English words and phrases in under 3 minutes.',
    coverUrl: 'https://images.unsplash.com/photo-1590602847861-f357a9332bbc?w=400&q=80',
    feedUrl: 'https://podcasts.files.bbci.co.uk/p02pc9tn.rss',
    episodes: [
      {
        id: 'bbc_ep_1',
        title: 'Catch 22 - What does it really mean?',
        description: 'Learn how native speakers use this phrase in modern everyday conversation.',
        audioUrl: 'https://download.bbc.co.uk/learningenglish/theenglishwespeak/tews_catch22.mp3',
        pubDate: '2026-11-04',
        duration: 240,
        channelTitle: 'BBC The English We Speak',
        coverUrl: 'https://images.unsplash.com/photo-1590602847861-f357a9332bbc?w=400&q=80',
        playbackPosition: 0,
        isCompleted: false,
      },
    ],
  },
];

export const usePodcastStore = create<PodcastState>((setStore, getStore) => ({
  channels: [],
  selectedChannelId: null,
  isLoading: false,
  isRefreshing: false,
  error: null,

  initPodcasts: () => initialization ??= (async () => {
    try {
      const saved = await get<PodcastChannel[]>(STORAGE_KEY_PODCASTS);
      let channels = saved ?? DEFAULT_CHANNELS;
      const progress = await readProgress(channels.flatMap((channel) => channel.episodes.map((ep) => ep.id)));

      // Apply saved playback positions
      channels = channels.map((ch) => ({
        ...ch,
        episodes: ch.episodes.map((ep) => ({
          ...ep,
          playbackPosition: progress.get(ep.id)?.position ?? ep.playbackPosition ?? 0,
          isCompleted: progress.get(ep.id)?.completed ?? ep.isCompleted ?? false,
        })),
      }));

      setStore({
        channels,
        selectedChannelId: channels[0]?.id ?? null,
      });
    } catch (e) {
      console.warn('Failed to load podcasts from storage:', e);
      setStore({ channels: DEFAULT_CHANNELS, selectedChannelId: DEFAULT_CHANNELS[0].id });
    }
  })(),

  cancelPodcastFeed: () => {
    if (!feedRequest) return;
    feedRequest.abort();
    feedRequest = null;
    setStore({ isLoading: false, error: null });
  },

  addPodcastFeed: async (rssUrl: string) => {
    feedRequest?.abort();
    const request = new AbortController();
    feedRequest = request;
    const timeout = AbortSignal.timeout(15_000);
    const signal = AbortSignal.any([request.signal, timeout]);
    setStore({ isLoading: true, error: null });
    try {
      await getStore().initPodcasts();
      signal.throwIfAborted();
      const url = feedKey(rssUrl);
      const { title, author, description, coverUrl, episodes } = await fetchFeed(url, signal);
      const progress = await readProgress(episodes.map((episode) => episode.id));
      signal.throwIfAborted();
      for (const episode of episodes) {
        episode.playbackPosition = progress.get(episode.id)?.position ?? 0;
        episode.isCompleted = progress.get(episode.id)?.completed ?? false;
      }

      const newChannel: PodcastChannel = {
        id: 'podcast_' + url,
        title,
        author,
        description,
        coverUrl,
        feedUrl: url,
        episodes,
        lastUpdated: Date.now(),
      };

      const duplicate = (channel: PodcastChannel) =>
        URL.canParse(channel.feedUrl) && new URL(channel.feedUrl).href.split('#')[0] === url;
      if (getStore().channels.some(duplicate)) throw new Error('Kênh podcast này đã có trong thư viện.');
      let added = false;
      await update<PodcastChannel[]>(STORAGE_KEY_PODCASTS, (saved) => {
        const channels = saved ?? DEFAULT_CHANNELS;
        if (signal.aborted || channels.some(duplicate)) return channels;
        added = true;
        return [newChannel, ...channels];
      });
      if (!added) {
        signal.throwIfAborted();
        throw new Error('Kênh podcast này đã có trong thư viện.');
      }
      setStore(({ channels, selectedChannelId }) => ({
        channels: [newChannel, ...channels],
        selectedChannelId: feedRequest === request ? newChannel.id : selectedChannelId,
      }));
      return true;
    } catch (err: unknown) {
      if (feedRequest === request) {
        const error = timeout.aborted ? 'Tải nguồn RSS quá thời gian chờ.' :
          err instanceof Error ? err.message : 'Lỗi khi nạp nguồn RSS Podcast.';
        setStore({ error });
      }
      return false;
    } finally {
      if (feedRequest === request) {
        feedRequest = null;
        setStore({ isLoading: false });
      }
    }
  },

  removePodcastChannel: async (channelId: string) => {
    try {
      await update<PodcastChannel[]>(STORAGE_KEY_PODCASTS, (saved) =>
        (saved ?? DEFAULT_CHANNELS).filter((channel) => channel.id !== channelId));
      setStore(({ channels, selectedChannelId }) => {
        const remaining = channels.filter((channel) => channel.id !== channelId);
        return {
          channels: remaining,
          selectedChannelId: selectedChannelId === channelId ? remaining[0]?.id ?? null : selectedChannelId,
        };
      });
    } catch {
      setStore({ error: 'Không thể lưu thay đổi danh sách podcast. Hãy thử lại.' });
    }
  },

  selectChannel: (selectedChannelId) => setStore({ selectedChannelId }),

  playEpisode: async (selectedEpisode: PodcastEpisode) => {
    let episode = selectedEpisode;
    for (const channel of getStore().channels) {
      const latest = channel.episodes.find(({ id }) => id === selectedEpisode.id);
      if (latest) {
        episode = latest;
        break;
      }
    }
    const track: Track = {
      id: episode.id,
      title: episode.title,
      artist: episode.channelTitle,
      album: 'Podcast',
      duration: episode.duration,
      source: 'podcast',
      url: episode.audioUrl,
      coverUrl: episode.coverUrl,
      dateAdded: Date.now(),
    };

    useQueueStore.getState().setQueue([track], 0);
    const startAt = !episode.isCompleted && episode.playbackPosition > 3 ? episode.playbackPosition : 0;
    await usePlayerStore.getState().playTrack(track, true, startAt);
  },

  saveEpisodePosition: async (episodeId, position, duration) => {
    if (!Number.isFinite(position) || position < 0) return;
    try {
      const threshold = readPrefs().podcastPlayedThreshold;
      const knownDuration = duration && Number.isFinite(duration) && duration > 0 ? duration : 0;
      const finished = knownDuration > 0 && position > 0 && knownDuration - position <= threshold;
      await writeProgress(episodeId, (previous) => ({ ...previous, position,
        ...(finished ? { completed: true } : {}) }));

      const updated = patchEpisode(getStore().channels, episodeId, (ep) => {
        const nextDuration = knownDuration || ep.duration;
        const completed = ep.isCompleted || finished;
        return ep.playbackPosition === position && ep.duration === nextDuration && ep.isCompleted === completed ? ep
          : { ...ep, playbackPosition: position, duration: nextDuration, isCompleted: completed };
      });
      setStore({ channels: updated });
    } catch (e) {
      console.warn('Failed to save podcast playback position:', e);
    }
  },

  markEpisodePlayed: async (episodeId, played) => {
    try {
      await writeProgress(episodeId, (previous) => ({ ...previous, completed: played, ...(!played ? { position: 0 } : {}) }));
      setStore(({ channels }) => ({
        channels: patchEpisode(channels, episodeId, (ep) => ({ ...ep, isCompleted: played, playbackPosition: played ? ep.playbackPosition : 0 })),
      }));
    } catch {
      setStore({ error: 'Không thể lưu trạng thái đã nghe.' });
    }
  },

  markChannelPlayed: async (channelId, played) => {
    const channel = getStore().channels.find(({ id }) => id === channelId);
    if (!channel) return;
    try {
      const ids = channel.episodes.map(({ id }) => id);
      await Promise.all(ids.map((id) => writeProgress(id, (previous) => ({ ...previous, completed: played,
        ...(!played ? { position: 0 } : {}) }))));
      setStore(({ channels }) => ({
        channels: channels.map((ch) => ch.id === channelId
          ? { ...ch, episodes: ch.episodes.map((ep) => ({ ...ep, isCompleted: played, playbackPosition: played ? ep.playbackPosition : 0 })) }
          : ch),
      }));
    } catch {
      setStore({ error: 'Không thể lưu trạng thái đã nghe.' });
    }
  },

  refreshChannel: async (channelId) => {
    await getStore().initPodcasts();
    const channel = getStore().channels.find(({ id }) => id === channelId);
    if (!channel) return false;
    try {
      const signal = AbortSignal.timeout(REFRESH_TIMEOUT_MS);
      const feed = await fetchFeed(channel.feedUrl, signal);
      const progress = await readProgress(feed.episodes.map((episode) => episode.id));
      const previous = new Map(channel.episodes.map((ep) => [ep.id, ep]));
      const episodes = feed.episodes.map((ep) => ({
        ...ep,
        duration: ep.duration || previous.get(ep.id)?.duration || 0,
        playbackPosition: progress.get(ep.id)?.position ?? 0,
        isCompleted: progress.get(ep.id)?.completed ?? false,
      }));
      const refreshed: PodcastChannel = {
        ...channel,
        title: feed.title,
        author: feed.author,
        description: feed.description,
        coverUrl: feed.coverUrl === FALLBACK_COVER ? channel.coverUrl : feed.coverUrl,
        episodes,
        lastUpdated: Date.now(),
      };
      setStore(({ channels }) => ({
        channels: channels.map((ch) => (ch.id === channelId ? refreshed : ch)),
      }));
      await set(STORAGE_KEY_PODCASTS, getStore().channels);
      return true;
    } catch {
      return false;
    }
  },

  refreshAllChannels: async (silent = false) => {
    await getStore().initPodcasts();
    if (getStore().isRefreshing) return;
    const due = getStore().channels.filter((ch) =>
      !silent || !ch.lastUpdated || Date.now() - ch.lastUpdated > REFRESH_MIN_INTERVAL_MS);
    if (!due.length) return;
    setStore({ isRefreshing: true, ...(silent ? {} : { error: null }) });
    let failed = 0;
    const queue = [...due];
    const worker = async () => {
      for (let channel = queue.shift(); channel; channel = queue.shift()) {
        if (!(await getStore().refreshChannel(channel.id))) failed++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(REFRESH_CONCURRENCY, due.length) }, worker));
    setStore({
      isRefreshing: false,
      ...(!silent && failed > 0 ? { error: `Không thể cập nhật ${failed} kênh. Hãy kiểm tra kết nối mạng.` } : {}),
    });
  },
}));
