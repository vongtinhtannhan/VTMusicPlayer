// Reproducible synthetic measurements; these are not browser CPU/RAM/FPS measurements.
// Run: node tests/performance-audit.cjs
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { performance } = require('node:perf_hooks');
const ts = require('typescript');
const assert = require('node:assert/strict');

function load(file, dependencies = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '..', 'src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  runInNewContext(outputText, { exports, console, URL, AbortController, AbortSignal, performance,
    require(name) {
      if (name === 'zustand') return require('zustand');
      assert.ok(Object.hasOwn(dependencies, name), `Missing mock: ${name}`);
      return dependencies[name];
    },
  });
  return exports;
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
function measure(task) { const start = performance.now(); task(); return performance.now() - start; }
const rounded = (value) => Math.round(value * 100) / 100;

async function main() {
  const search = load('utils/search.ts');
  const fields = (item) => [item.title, item.artist, item.album, item.genre, item.fileName];
  const searchResults = [];
  for (const size of [10_000, 50_000]) {
    const items = Array.from({ length: size }, (_, i) => ({ id: `track-${i}`, title: `Đặng Hà - Bài hát ${i}`,
      artist: `Nghệ sĩ ${i % 100}`, album: `Tuyển tập ${i % 500}`, genre: 'Nhạc Việt', fileName: `bai-hat-${i}.flac` }));
    const cache = search.createSearchIndex(fields);
    const original = cache.update(items);
    const favoriteEdit = items.map((item, i) => i === 10 ? { ...item, isFavorite: true } : item);
    const before = [], after = [];
    // Discard one warm-up for each path, then alternate seven runs.
    items.map((item) => search.buildSearchKey(...fields(item)));
    cache.update(favoriteEdit);
    for (let run = 0; run < 7; run++) {
      before.push(measure(() => items.map((item) => search.buildSearchKey(...fields(item)))));
      after.push(measure(() => assert.equal(cache.update(favoriteEdit), original)));
    }
    searchResults.push({ tracks: size, samples: 7, rebuildKeysMedianMs: rounded(median(before)),
      reuseIndexMedianMs: rounded(median(after)), reusedRows: original.length });
  }

  const channels = Array.from({ length: 50 }, (_, c) => ({ id: `channel-${c}`,
    episodes: Array.from({ length: 1000 }, (_, e) => ({ id: `episode-${c}-${e}`, title: `Tập ${e}`,
      duration: 180, playbackPosition: 0, isCompleted: false })) }));
  const positions = Object.fromEntries(channels.flatMap((channel) => channel.episodes.map((ep) => [ep.id, 0])));
  const data = new Map([['vt_music_podcast_channels', channels], ['vt_music_podcast_positions', positions]]);
  let writtenBytes = 0, writes = 0;
  const db = { get: async (key) => data.get(key), getMany: async (keys) => keys.map((key) => data.get(key)),
    set: async (key, value) => data.set(key, value),
    update: async (key, apply) => {
      const value = apply(data.get(key));
      writes++; writtenBytes += Buffer.byteLength(JSON.stringify(value));
      data.set(key, value);
    } };
  const { usePodcastStore, podcastUnplayedCount } = load('stores/usePodcastStore.ts', {
    'idb-keyval': db, './usePlayerStore': {}, './useQueueStore': {},
    './usePrefsStore': { readPrefs: () => ({ podcastPlayedThreshold: 30 }) },
  });
  await usePodcastStore.getState().initPodcasts();
  for (const channel of usePodcastStore.getState().channels) podcastUnplayedCount(channel.episodes);
  const initial = usePodcastStore.getState().channels;
  const id = initial[0].episodes[0].id;
  const legacyCopy = initial.map((channel) => ({ ...channel, episodes: channel.episodes.map((ep) => ep.id === id
    ? { ...ep, playbackPosition: 1 } : ep) }));
  await usePodcastStore.getState().saveEpisodePosition(id, 1, 180); // warm the episode indexes
  const writeSamples = [];
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    await usePodcastStore.getState().saveEpisodePosition(id, i + 2, 180);
    writeSamples.push(performance.now() - start);
  }
  const current = usePodcastStore.getState().channels;
  const results = { environment: { node: process.version, platform: process.platform }, search: searchResults,
    podcast: { channels: 50, episodes: 50_000, ticks: writes,
      legacyPositionValueBytesPerTick: Buffer.byteLength(JSON.stringify({ ...positions, [id]: 1 })),
      newPositionValueBytesPerTick: writtenBytes / writes,
      legacyChangedChannelsPerTick: legacyCopy.filter((channel, i) => channel !== initial[i]).length,
      newChangedChannelsAcrossTicks: current.filter((channel, i) => channel !== initial[i]).length,
      savePositionMedianMs: rounded(median(writeSamples)) },
    limits: 'Synthetic Node VM data; byte counts cover serialized values, exclude keys/IndexedDB overhead. Search timings cover indexing only, not total UI latency.' };
  assert.equal(results.podcast.newChangedChannelsAcrossTicks, 1);
  console.log(JSON.stringify(results, null, 2));
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
