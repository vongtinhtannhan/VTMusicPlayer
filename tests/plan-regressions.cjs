const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const zustand = require('zustand');

function load(path, dependencies, globals = {}) {
  const source = readFileSync(join(__dirname, '..', 'src', path), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require(name) {
      if (name === 'zustand') return zustand;
      assert.ok(Object.hasOwn(dependencies, name), 'Missing mock for ' + name);
      return dependencies[name];
    },
    window: { setTimeout, clearTimeout, addEventListener() {} },
    console, URL, URLSearchParams, Blob, crypto: globalThis.crypto, Uint8Array, AbortController, AbortSignal,
    DOMException, setTimeout, clearTimeout, performance,
    ...globals,
  }, { filename: path });
  return exports;
}

function storage(initial) {
  const data = new Map(initial);
  return {
    data,
    get: async (key) => structuredClone(data.get(key)),
    set: async (key, value) => data.set(key, structuredClone(value)),
    setMany: async (entries) => {
      for (const [key, value] of entries) data.set(key, structuredClone(value));
    },
    getMany: async (keys) => keys.map((key) => structuredClone(data.get(key))),
    del: async (key) => data.delete(key),
    delMany: async (keys) => { for (const key of keys) data.delete(key); },
    update: async (key, apply) => data.set(key, structuredClone(apply(structuredClone(data.get(key))))),
    createStore: () => ({}),
  };
}

const track = { id: 'a', title: 'A', artist: 'Artist', album: 'Album', duration: 180, source: 'radio' };
const noops = new Proxy({}, { get: () => () => {} });

function playerFixture() {
  let time = 0;
  let plays = 0;
  let source = '';
  let engineVolume = 0;
  const audio = {
    paused: true,
    seeking: false,
    pause() { this.paused = true; },
    getAttribute() { return source; },
    get src() { return source; },
  };
  const engine = {
    ...Object.fromEntries(['cancelFade', 'setVolume', 'setPlaybackRate', 'stopOutgoing', 'runCrossfade', 'setTrackGain'].map((key) => [key, () => {}])),
    canCrossfade: () => false,
    setVolume: (value) => { engineVolume = value; },
    beginCrossfade: () => '',
    isCrossfading: () => false,
    getAudioElement: () => audio,
    stopExclusive: async () => {},
    isExclusiveActive: () => false,
    hasExclusiveSession: () => false,
    takeInterruptedPosition: () => null,
    getDuration: () => track.duration,
    getCurrentTime: () => time,
    seek: (seconds) => { time = seconds; },
    load: (value) => { source = value; time = 0; },
    play: async () => { plays++; audio.paused = false; },
    pause: () => audio.pause(),
  };
  const statsDb = storage();
  const { useStatsStore, flushStats } = load('stores/useStatsStore.ts', {
    'idb-keyval': statsDb, '../services/coverStore': {},
    '../services/statsAnalytics': load('services/statsAnalytics.ts', {}),
  });
  const queue = { currentTrack: track, queue: [track], currentIndex: 0, nextTrack: () => null, setCurrentIndex() {} };
  const toasts = [];
  let resolveUrl;
  let notifyOpening;
  const opening = new Promise((resolve) => { notifyOpening = resolve; });
  const audioStorage = {
    resolveTrackUrl: () => new Promise((resolve) => {
      resolveUrl = resolve;
      notifyOpening();
    }),
    retainPlaybackUrl() {},
    reportMediaError() {},
  };
  const { usePlayerStore } = load('stores/usePlayerStore.ts', {
    '../services/autoplay': { pickRelatedTrack: () => null },
    './usePrefsStore': { usePrefsStore: { getState: () => ({ gapless: false, autoplayRelated: false }) } },
    '../services/audioEngine': { audioEngine: engine },
    '../services/mediaSessionService': { MediaSessionService: noops },
    '../services/colorExtractor': {},
    '../services/scrobbleService': { ScrobbleService: noops },
    '../services/metadataService': {},
    '../services/audioStorage': { AudioStorage: audioStorage },
    './useQueueStore': { useQueueStore: { getState: () => queue } },
    './useStatsStore': { useStatsStore },
    './usePodcastStore': {},
    './useAudioOutputStore': {
      useAudioOutputStore: { setState() {}, getState: () => ({ exclusiveEnabled: false }) },
    },
    './useLibraryStore': {},
    '../services/coverStore': {},
    '../utils/trackMedia': { hasTrackCover: () => false },
    '../utils/crossfade': load('utils/crossfade.ts', {}),
    '../services/loudnessService': { LoudnessService: {
      init: async () => {}, startBackgroundSweep() {}, gainFor: () => null, provisionalGainDb: () => 0,
      canAnalyze: () => false, request: async () => null,
    } },
    './useAudioEffectsStore': { useAudioEffectsStore: {
      getState: () => ({ isLoudnessNormalizationEnabled: false }), subscribe: () => () => {},
    } },
    './useToastStore': { useToastStore: { getState: () => ({ show(toast) { toasts.push(toast); return 0; }, dismiss() {} }) } },
  }, {
    console: { warn() {} },
    MediaError: { MEDIA_ERR_ABORTED: 1, MEDIA_ERR_NETWORK: 2, MEDIA_ERR_DECODE: 3, MEDIA_ERR_SRC_NOT_SUPPORTED: 4 },
  });
  const player = usePlayerStore.getState();
  player.initAudioListeners();
  return {
    engine, queue, toasts,
    player, state: usePlayerStore.getState, stats: useStatsStore.getState, audio, flushStats, opening,
    plays: () => plays,
    engineVolume: () => engineVolume,
    resolveUrl: () => resolveUrl('https://example.invalid/audio'),
    tick: (position) => { time = position; audio.ontimeupdate({ isTrusted: true }); },
  };
}

test('D10-P01: quality rejects oversized native PCM before disk IPC or decoding', async () => {
  let reads = 0;
  const { QualityService } = load('services/qualityService.ts', {
    'idb-keyval': { ...storage(), entries: async () => [] },
    './audioAnalysisQueue': load('services/audioAnalysisQueue.ts', {}),
    './audioStorage': { AudioStorage: { getStoredAudioSource: async () => undefined,
      readDiskAudio: async () => { reads++; assert.fail('must not read oversized audio'); } } },
    './metadataParser': {}, './quality/workerClient': {}, './quality/verdict': {},
  }, { window: { electronAPI: { readAudioMetadata: async () => ({ size: 150e6, metadata: {
    format: { sampleRate: 192000, numberOfChannels: 6, duration: 600, lossless: true },
  } }) } } });
  await assert.rejects(QualityService.check({ ...track, source: 'local', path: 'D:/test.flac' }), /vượt giới hạn bộ nhớ/);
  assert.equal(reads, 0);
});

test('D10-P01: a lossy native file needs no whole-file IPC; accepted PCM uses a bounded read', async () => {
  let lossless = false, reads = 0;
  const { QualityService } = load('services/qualityService.ts', {
    'idb-keyval': { ...storage(), entries: async () => [] },
    './audioAnalysisQueue': load('services/audioAnalysisQueue.ts', {}),
    './audioStorage': { AudioStorage: { getStoredAudioSource: async () => undefined,
      readDiskAudio: async (_path, max) => { reads++; assert.equal(max, 200 * 1024 * 1024); return new Blob([new Uint8Array(100)]); } } },
    './metadataParser': {}, './quality/workerClient': { analyzeQuality: async () => ({}) },
    './quality/verdict': { evaluate: () => [], decide: () => ({ verdict: 'genuine' }) },
  }, { window: { electronAPI: { readAudioMetadata: async () => ({ size: 100, metadata: {
    format: { sampleRate: 48000, numberOfChannels: 2, duration: 10, lossless, codec: 'codec' },
  } }) } }, OfflineAudioContext: class {
    async decodeAudioData() { return { sampleRate: 48000, numberOfChannels: 2, duration: 10,
      getChannelData: () => new Float32Array(100) }; }
  } });
  const local = { ...track, source: 'local', path: 'D:/test.flac', size: 1e9 }; // stale library size; native stat is authoritative
  assert.equal((await QualityService.check(local)).kind, 'lossy');
  assert.equal(reads, 0);
  lossless = true;
  assert.equal((await QualityService.check(local)).kind, 'report');
  assert.equal(reads, 1);
});

test('D10-P01: cancellation cannot release a running decode slot; queued cancellation never runs', async () => {
  const { runAudioAnalysis } = load('services/audioAnalysisQueue.ts', {});
  const controller = new AbortController(), queuedController = new AbortController();
  let finish, secondStarted = false;
  const first = runAudioAnalysis(() => new Promise((resolve) => { finish = resolve; }), controller.signal);
  const cancelled = runAudioAnalysis(async () => assert.fail('cancelled queue item ran'), queuedController.signal);
  const rejected = assert.rejects(cancelled, { name: 'AbortError' });
  const second = runAudioAnalysis(async () => { secondStarted = true; });
  controller.abort(); queuedController.abort();
  await rejected;
  assert.equal(secondStarted, false);
  finish();
  await first; await second;
  assert.equal(secondStarted, true);
});

test('D10-P02: quality worker client transfers PCM and terminates immediately on cancellation', async () => {
  let target, request, transfers, terminated = 0;
  const { analyzeQuality } = load('services/quality/workerClient.ts', {
    './createQualityWorker': { createQualityWorker: () => (target = {
      postMessage: (message, buffers) => { transfers = buffers.length; request = structuredClone(message, { transfer: buffers }); },
      terminate: () => { terminated++; },
    }) },
  });
  const channels = [new Float32Array([0.5, 0.25]), new Float32Array([0.2, 0.1])];
  const abort = new AbortController();
  const pending = analyzeQuality(channels, 48000, 16, false, undefined, abort.signal);
  const rejected = assert.rejects(pending, { name: 'AbortError' });
  assert.equal(channels[0].byteLength, 0);
  assert.equal(transfers, 2);
  assert.equal(request.channels[0][0], 0.5);
  abort.abort(); await rejected;
  assert.equal(terminated, 1);
  target.onmessage({ data: { measured: {} } }); // late worker reply is ignored
  assert.equal(terminated, 1);
});

test('D10-P01: real quality and loudness services share the slot through a cancelled decode', async () => {
  const shared = load('services/audioAnalysisQueue.ts', {});
  let began, finish, loudnessReads = 0;
  const ready = new Promise((resolve) => { began = resolve; });
  const { QualityService } = load('services/qualityService.ts', {
    'idb-keyval': { ...storage(), entries: async () => [] }, './audioAnalysisQueue': shared,
    './audioStorage': { AudioStorage: { getStoredAudioSource: async () => new Blob([new Uint8Array(100)]) } },
    './metadataParser': { parseAudioMetadata: async () => ({ format: {
      duration: 1, sampleRate: 48000, numberOfChannels: 2, lossless: true,
    } }) }, './quality/workerClient': {}, './quality/verdict': {},
  }, { OfflineAudioContext: class {
    decodeAudioData() { began(); return new Promise((resolve) => { finish = () => resolve({}); }); }
  } });
  const { LoudnessService } = loudnessFixture(async () => {
    loudnessReads++;
    return { size: 100, tags: { tagTrackGain: -3 }, parsed: true };
  }, undefined, shared);
  const abort = new AbortController();
  const qualityJob = QualityService.check({ ...track, source: 'local' }, { signal: abort.signal });
  const rejected = assert.rejects(qualityJob, { name: 'AbortError' });
  await ready;
  const loudnessJob = LoudnessService.request({ ...track, id: 'loud', source: 'local', path: 'D:/test.flac' });
  abort.abort();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(loudnessReads, 0);
  finish(); await rejected;
  assert.equal((await loudnessJob).source, 'tags');
  assert.equal(loudnessReads, 1);
});

test('D10-P02: worker failure releases the job and a fresh worker can serve the next request', async () => {
  const workers = [];
  const { analyzeQuality } = load('services/quality/workerClient.ts', {
    './createQualityWorker': { createQualityWorker: () => {
      const worker = { postMessage() {}, terminate() { worker.stopped = true; } };
      workers.push(worker); return worker;
    } },
  });
  const failed = analyzeQuality([new Float32Array(8)], 48000, 16, false);
  const rejected = assert.rejects(failed, /đã dừng/);
  workers[0].onerror({ preventDefault() {} }); await rejected;
  assert.equal(workers[0].stopped, true);
  const next = analyzeQuality([new Float32Array(8)], 48000, 16, false);
  workers[1].onmessage({ data: { measured: { loudFrames: 0 } } });
  assert.equal((await next).loudFrames, 0);
  assert.equal(workers[1].stopped, true);
});

test('D10-P02: actual quality worker returns the same measurements as the pure analyzer', () => {
  const { analyzer } = quality();
  const channels = [Float32Array.from({ length: 48000 }, (_, i) => Math.round(Math.sin(i / 12) * 10000) / 32768)];
  let result;
  const scope = { postMessage: (message) => { if (message.measured) result = message.measured; } };
  load('workers/quality.worker.ts', { '../services/quality/analyzer': analyzer }, { self: scope, ...qGlobals });
  scope.onmessage({ data: { channels, sampleRate: 48000, declaredBits: 16, spectrogram: true } });
  const expected = new analyzer.QualityAnalyzer(channels, 48000, 16, true).finish();
  assert.deepEqual(JSON.parse(JSON.stringify(result)), JSON.parse(JSON.stringify(expected)));
});

test('D10-P03: speculative prefetch is skipped for hidden tabs, slow connections and save-data', () => {
  const { canPrefetch } = load('utils/prefetchPolicy.ts', {});
  assert.equal(canPrefetch(true), true);
  assert.equal(canPrefetch(false), false);
  for (const effectiveType of ['slow-2g', '2g', '3g']) assert.equal(canPrefetch(true, { effectiveType }), false);
  assert.equal(canPrefetch(true, { saveData: true, effectiveType: '4g' }), false);
  assert.equal(canPrefetch(true, { saveData: false, effectiveType: '4g' }), true);
});

test('D10-P04: overlapping translations share a request, but cancelling one consumer preserves the other', async () => {
  let release, networkSignal, calls = 0;
  const { TranslationService } = load('services/translationService.ts', {}, { fetch: async (_url, { signal }) => {
    calls++; networkSignal = signal;
    await new Promise((resolve) => { release = resolve; });
    return { ok: true, json: async () => [[['Hello', 'Xin chào']], null, 'vi'] };
  } });
  const a = new AbortController(), b = new AbortController();
  const first = TranslationService.translateLyrics([{ time: 1, text: 'Xin chào' }], undefined, a.signal);
  const rejected = assert.rejects(first, { name: 'AbortError' });
  const second = TranslationService.translateLyrics([{ time: 10, text: 'Xin chào' }], undefined, b.signal);
  a.abort(); await rejected;
  assert.equal(networkSignal.aborted, false);
  release();
  const result = await second;
  assert.equal(calls, 1);
  assert.equal(result.translatedLines[0].time, 10);
  assert.equal(result.translatedLines[0].translation, 'Hello');
});

test('D10-P04: cancelling every consumer aborts network and does not cache a late response', async () => {
  const replies = [], signals = [];
  const { TranslationService } = load('services/translationService.ts', {}, { fetch: (_url, { signal }) => {
    signals.push(signal);
    return new Promise((resolve) => { replies.push(() => resolve({ ok: true, json: async () => [[['Hello']], null, 'vi'] })); });
  } });
  const controller = new AbortController();
  const lines = [{ time: 1, text: 'Xin chào' }];
  const first = TranslationService.translateLyrics(lines, undefined, controller.signal);
  const rejected = assert.rejects(first, { name: 'AbortError' });
  controller.abort(); await rejected;
  assert.equal(signals[0].aborted, true);
  const second = TranslationService.translateLyrics(lines);
  assert.equal(signals.length, 2);
  replies[0](); replies[1]();
  assert.equal((await second).translatedLines[0].translation, 'Hello');
});

test('D10-P04: changing tracks aborts the old lyric translation and does not overwrite the new song', async () => {
  const signals = [];
  const store = lyricsFixture({ db: storage([['vt_music_lyrics_translation_enabled', true]]), translate: (_lines, _lang, signal) => {
    signals.push(signal);
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  const first = store.getState().fetchLyricsForTrack({ ...track, localLrcText: '[00:01.00]Hello' });
  // Initialization reads both settings before starting the first translation.
  while (!signals.length) await new Promise((resolve) => setImmediate(resolve));
  await store.getState().setTranslationEnabled(false);
  await store.getState().fetchLyricsForTrack({ ...track, id: 'other', localLrcText: '[00:02.00]Other' });
  await first;
  assert.equal(signals[0].aborted, true);
  assert.equal(store.getState().isTranslating, false);
  assert.equal(store.getState().lyricsData.parsedLines[0].text, 'Other');
});

// Fake translator that behaves like the real one: leading/trailing blank lines are trimmed away.
const fakeTranslator = (calls, lang = 'en') => async (url, init) => {
  calls?.push({ url, init });
  const q = new URLSearchParams(init.body ?? url.split('?')[1]).get('q');
  const out = q.trim().split('\n').map((line) => (/^[\x00-\x7f]*$/.test(line) && lang !== 'en' ? line : 'VI ' + line)).join('\n');
  return { ok: true, json: async () => [[[out, q]], null, lang] };
};

test('D10-T01: intro and interlude markers do not shift translations to other lines', async () => {
  const { TranslationService } = load('services/translationService.ts', {}, { fetch: fakeTranslator() });
  const lines = ['♪', '', 'Hello', '♪', '   ', 'Good night'].map((text, time) => ({ time, text }));
  const { translatedLines } = await TranslationService.translateLyrics(lines);
  assert.deepEqual(Array.from(translatedLines, (l) => l.translation), [undefined, undefined, 'VI Hello', undefined, undefined, 'VI Good night']);
});

test('D10-T02: lyrics are sent in the request body so long songs do not exceed the URL limit', async () => {
  const calls = [];
  const { TranslationService } = load('services/translationService.ts', {}, { fetch: fakeTranslator(calls) });
  await TranslationService.translateLyrics(Array.from({ length: 200 }, (_, time) => ({ time, text: '君の名前を呼んだ夜が明けるまで ' + time })));
  for (const { url, init } of calls) {
    assert.equal(init.method, 'POST');
    assert.ok(url.length < 200);
  }
});

test('D10-T05: a line the translator leaves unchanged is not shown twice', async () => {
  const { TranslationService } = load('services/translationService.ts', {}, { fetch: fakeTranslator(undefined, 'ja') });
  const { translatedLines } = await TranslationService.translateLyrics([{ time: 1, text: '君の名前' }, { time: 2, text: 'I love you' }]);
  assert.deepEqual(Array.from(translatedLines, (l) => l.translation), ['VI 君の名前', undefined]);
});

test('D10-T03: a failed translation is flagged and leaves no fake language, then clears on a successful retry', async () => {
  let fail = true;
  const store = lyricsFixture({
    db: storage([['vt_music_lyrics_translation_enabled', true]]),
    translate: async (lines) => fail
      ? { translatedLines: lines, detectedLang: 'unknown', targetLang: 'vi', failed: true }
      : { translatedLines: lines.map((line) => ({ ...line, translation: 'dịch' })), detectedLang: 'en', targetLang: 'vi' },
  });
  await store.getState().fetchLyricsForTrack({ ...track, localLrcText: '[00:01.00]Hello' });
  assert.equal(store.getState().translationFailed, true);
  assert.equal(store.getState().isTranslating, false);
  assert.equal(store.getState().lyricsData.detectedLang, undefined);
  fail = false;
  await store.getState().setTranslationEnabled(false);
  assert.equal(store.getState().translationFailed, false);
  await store.getState().setTranslationEnabled(true);
  assert.equal(store.getState().translationFailed, false);
  assert.equal(store.getState().lyricsData.parsedLines[0].translation, 'dịch');
});

test('D10-K01: changing the lyric offset moves the highlighted line even while paused', async () => {
  const store = lyricsFixture();
  await store.getState().fetchLyricsForTrack({ ...track, localLrcText: '[00:10.00]One\n[00:12.00]Two' });
  store.getState().updateActiveLine(11.8);
  assert.equal(store.getState().activeLineIndex, 0);
  store.getState().adjustLyricOffset(0.5);
  assert.equal(store.getState().activeLineIndex, 1);
  store.getState().setLyricOffset(-2);
  assert.equal(store.getState().activeLineIndex, -1);
});

test('D10-K02: seeking to a lyric line lands where that line is highlighted with the offset applied', () => {
  const { lineSeekTime } = load('services/lyrics/parsers.ts', {});
  for (const offset of [-5, -0.3, 0, 0.1, 2.5]) {
    const landed = lineSeekTime(12.34, offset) + offset;
    assert.ok(landed >= 12.34 && landed < 12.35, `offset ${offset} landed at ${landed}`);
  }
  assert.equal(lineSeekTime(1, 5), 0);
});

test('D10-P05: a favorite edit reuses search/sort rows; title and genre edits invalidate only their own row', () => {
  const { createSearchIndex, matchesQuery, parseQuery } = load('utils/search.ts', {});
  const index = createSearchIndex((item) => [item.title, item.artist, item.album, item.genre]);
  const items = [{ ...track, id: '1', title: 'Đặng Hà', genre: 'Pop' }, { ...track, id: '2', title: 'Live' }];
  const original = index.update(items);
  assert.equal(index.update([{ ...items[0], isFavorite: true }, items[1]]), original);
  assert.equal(matchesQuery(original[0].key, parseQuery('dang ha')), true);
  const changed = index.update([{ ...items[0], title: 'Mới', genre: 'Rock' }, items[1]]);
  assert.notEqual(changed[0], original[0]);
  assert.equal(changed[1], original[1]);
  assert.equal(changed[0].fields[3], 'Rock');
  assert.equal(changed[0].bucket, 'M');
  assert.equal(index.update([items[1]]).length, 1);
});

test('D10-P04: translation cache evicts the oldest entry at its count limit', async () => {
  let calls = 0;
  const { TranslationService } = load('services/translationService.ts', {}, { fetch: async () => {
    calls++; return { ok: true, json: async () => [[['Hello']], null, 'vi'] };
  } });
  for (let i = 0; i < 201; i++) await TranslationService.translateLyrics([{ time: 1, text: `Bài ${i}` }]);
  assert.equal(calls, 201);
  await TranslationService.translateLyrics([{ time: 1, text: 'Bài 200' }]);
  assert.equal(calls, 201);
  await TranslationService.translateLyrics([{ time: 1, text: 'Bài 0' }]);
  assert.equal(calls, 202);
});

test('D10-P04: translation cache evicts large text before reaching its entry-count limit', async () => {
  let calls = 0;
  const text = 'x'.repeat(150000);
  const { TranslationService } = load('services/translationService.ts', {}, { fetch: async () => {
    calls++; return { ok: true, json: async () => [[[text]], null, 'vi'] };
  } });
  for (let i = 0; i < 4; i++) await TranslationService.translateLyrics([{ time: 1, text: text + i }]);
  await TranslationService.translateLyrics([{ time: 1, text: text + 3 }]);
  assert.equal(calls, 4);
  await TranslationService.translateLyrics([{ time: 1, text: text + 0 }]);
  assert.equal(calls, 5);
});

test('D10-P05: scroll bursts calculate the visible rows once per frame and cleanup cancels the pending frame', () => {
  let effect, state, scheduled = 0, cancelled = 0, frame;
  const listeners = {};
  const scroller = { scrollTop: 0, clientHeight: 680, getBoundingClientRect: () => ({ top: 0 }),
    addEventListener: (name, callback) => { listeners[name] = callback; },
    removeEventListener: (name) => { delete listeners[name]; } };
  const list = { getBoundingClientRect: () => ({ top: 100 - scroller.scrollTop }) };
  const { useVirtualRange } = load('utils/useVirtualRange.ts', { react: {
    useEffect: (fn) => { effect = fn; },
    useState: (initial) => { state = initial; return [state, (apply) => { state = apply(state); }]; },
  } }, { requestAnimationFrame: (fn) => { scheduled++; frame = fn; return scheduled; },
    cancelAnimationFrame: () => { cancelled++; }, window: { addEventListener() {}, removeEventListener() {} } });
  useVirtualRange({ current: scroller }, { current: list }, 100, 68);
  const cleanup = effect();
  assert.equal(state.end, 18);
  scroller.scrollTop = 1000;
  listeners.scroll(); listeners.scroll(); listeners.scroll();
  assert.equal(scheduled, 1);
  frame();
  assert.equal(state.start, 5); assert.equal(state.end, 31);
  listeners.scroll(); cleanup();
  assert.equal(cancelled, 1);
  assert.equal(listeners.scroll, undefined);
});

test('D10-P06: progress writes one episode, preserves unrelated channels, migrates legacy values and cached counts', async () => {
  const first = { id: 'ep-a', title: 'A', duration: 180, isCompleted: false, playbackPosition: 0 };
  const second = { ...first, id: 'ep-b' };
  const channels = [{ id: 'a', episodes: [first, second] }, { id: 'b', episodes: [{ ...first, id: 'ep-c' }] }];
  const db = storage([['vt_music_podcast_channels', channels], ['vt_music_podcast_positions', { 'ep-a': 42 }],
    ['vt_music_podcast_completed', { 'ep-a': true }]]);
  const writes = [];
  const update = db.update;
  db.update = async (key, apply) => { writes.push(key); return update(key, apply); };
  const f = podcastFixture(db);
  await f.state().initPodcasts();
  const before = f.state().channels;
  assert.equal(before[0].episodes[0].playbackPosition, 42);
  assert.equal(before[0].episodes[0].isCompleted, true);
  assert.equal(f.countUnplayed(before[0].episodes), 1);
  await f.state().saveEpisodePosition('ep-b', 10, 180);
  assert.equal(f.state().channels[1], before[1]);
  assert.equal(f.state().channels[0].episodes[0], before[0].episodes[0]);
  assert.deepEqual(writes, ['vt_music_podcast_progress_ep-b']);
  await f.state().saveEpisodePosition('ep-b', 170, 180);
  assert.equal(f.countUnplayed(f.state().channels[0].episodes), 0);
  await f.state().markEpisodePlayed('ep-a', false);
  const reopened = podcastFixture(db);
  await reopened.state().initPodcasts();
  assert.equal(reopened.state().channels[0].episodes[0].playbackPosition, 0);
  assert.equal(reopened.state().channels[0].episodes[0].isCompleted, false);
  assert.equal(reopened.state().channels[0].episodes[1].playbackPosition, 170);
  assert.equal(db.data.get('vt_music_podcast_positions')['ep-a'], 42); // legacy kept read-only
});

function connectionFixture(options = {}) {
  const db = options.db ?? storage();
  const reply = (body = {}) => ({ ok: true, json: async () => ({ 'subsonic-response': { status: 'ok', ...body } }) });
  const library = {
    tracks: [], initLibrary: async () => {},
    removeTracksBySource: async () => { library.tracks = []; },
    mergeRemoteTracks: async (tracks) => {
      library.tracks = tracks;
      return { added: tracks.length, updated: 0, removed: 0, total: tracks.length };
    },
    ...options.library,
  };
  const { useSubsonicStore: store } = load('stores/useSubsonicStore.ts', {
    'idb-keyval': db, './usePrefsStore': { usePrefsStore: { getState: () => ({ subsonicMaxBitRate: 0 }) } },
    '../services/md5': { md5: () => 'token' },
    './useLibraryStore': { useLibraryStore: { getState: () => library } },
  }, {
    URLSearchParams, setTimeout, clearTimeout,
    window: { electronAPI: options.api },
    fetch: options.fetch ?? (async (raw) => {
      const url = new URL(raw);
      if (url.pathname.endsWith('ping.view')) return reply({ type: 'navidrome' });
      if (url.pathname.endsWith('search3.view')) return reply({ searchResult3: {
        song: url.searchParams.get('songOffset') === '0' ? [{ id: 'same', title: url.hostname }] : [],
      } });
      return reply();
    }),
  });
  return { store, library, db, reply };
}

for (const fail of [false, true]) {
  test('D10-B06: disconnect cancels a late connection ' + (fail ? 'failure' : 'success'), async () => {
    let settle, started;
    const ready = new Promise((resolve) => { started = resolve; });
    const f = connectionFixture({ fetch: async () => {
      started();
      return new Promise((resolve, reject) => {
        settle = () => fail ? reject(new Error('late')) : resolve(f.reply());
      });
    } });
    const pending = f.store.getState().connect('https://a.example', 'alice', 'secret');
    await ready;
    await f.store.getState().disconnect();
    settle();
    assert.equal(await pending, false);
    assert.equal(f.store.getState().config.connected, false);
    assert.equal(f.store.getState().isConnecting, false);
    assert.equal(f.store.getState().error, null);
    assert.equal(f.db.data.get('vt_music_subsonic_config').connected, false);
  });
}

test('D10-B06: a newer connection wins when responses arrive in reverse order', async () => {
  let settle, started;
  const ready = new Promise((resolve) => { started = resolve; });
  const f = connectionFixture({ fetch: async (raw) => {
    if (new URL(raw).hostname === 'a.example') {
      started();
      return new Promise((resolve) => { settle = () => resolve(f.reply()); });
    }
    return f.reply();
  } });
  const old = f.store.getState().connect('https://a.example', 'alice', 'old');
  await ready;
  assert.equal(await f.store.getState().connect('https://b.example', 'bob', 'new'), true);
  settle();
  assert.equal(await old, false);
  assert.equal(f.store.getState().config.url, 'https://b.example');
  assert.equal(f.db.data.get('vt_music_subsonic_config').username, 'bob');
});

test('D10-B06: disconnect clears credentials after an in-flight credential write finishes', async () => {
  let finishWrite, started;
  const ready = new Promise((resolve) => { started = resolve; });
  const writes = [];
  const f = connectionFixture({ api: { storeProtectedCredential: async (_key, value) => {
    if (value) {
      started();
      await new Promise((resolve) => { finishWrite = resolve; });
    }
    writes.push(value);
    return true;
  } } });
  const pending = f.store.getState().connect('https://a.example', 'alice', 'secret');
  await ready;
  const disconnecting = f.store.getState().disconnect();
  finishWrite();
  await disconnecting;
  assert.equal(await pending, false);
  assert.deepEqual(writes, ['secret', '']);
  assert.equal(f.db.data.get('vt_music_subsonic_config').connected, false);
});

test('D10-B09: retained legacy tracks keep their IDs and owner; changing server/account requires explicit removal', async () => {
  const config = { url: 'https://a.example', username: 'alice', connected: false };
  const f = connectionFixture({ db: storage([['vt_music_subsonic_config', config]]), library: {
    tracks: [{ ...track, id: 'subsonic_same', source: 'subsonic', isFavorite: true }],
  } });
  assert.equal(await f.store.getState().connect(config.url, config.username, 'secret'), true);
  await f.store.getState().syncLibrary('full');
  assert.equal(f.library.tracks[0].id, 'subsonic_same');
  assert.equal(new URL(f.store.getState().getStreamUrl('subsonic_same')).searchParams.get('id'), 'same');
  await f.store.getState().disconnect(false);
  assert.equal(f.db.data.get('vt_music_subsonic_config').url, config.url);
  assert.equal(f.db.data.get('vt_music_subsonic_config').username, config.username);
  assert.equal(await f.store.getState().connect('https://b.example', 'alice', 'secret'), false);
  assert.equal(await f.store.getState().connect(config.url, 'bob', 'secret'), false);
  assert.equal(f.library.tracks.length, 1);
  await f.store.getState().disconnect(true);
  assert.equal(await f.store.getState().connect('https://b.example', 'bob', 'secret'), true);
  await f.store.getState().syncLibrary('full');
  const b = f.library.tracks[0].id;
  assert.ok(b.startsWith('subsonic_v2:'));
  assert.notEqual(b, 'subsonic_same');
  assert.equal(new URL(f.store.getState().getStreamUrl(b)).searchParams.get('id'), 'same');
  assert.equal(f.store.getState().getStreamUrl('subsonic_same'), null);
  const cover = f.store.getState().getCoverArtUrl('al-album', 128, b);
  assert.equal(new URL(cover).searchParams.get('id'), 'al-album');
  await f.store.getState().disconnect(true);
  await f.store.getState().connect(config.url, config.username, 'secret');
  await f.store.getState().syncLibrary('full');
  assert.notEqual(f.library.tracks[0].id, b);
  assert.equal(f.store.getState().getStreamUrl(b), null);
  assert.equal(f.store.getState().getCoverArtUrl('al-album', 128, b), null);
});

test('D10-B09: unknown legacy ownership is never guessed from a new login', async () => {
  const f = connectionFixture({ library: { tracks: [{ ...track, source: 'subsonic', id: 'subsonic_old' }] } });
  assert.equal(await f.store.getState().connect('https://a.example', 'alice', 'secret'), false);
  assert.equal(f.library.tracks.length, 1);
  assert.match(f.store.getState().error, /xóa bài hát/);
});

test('D10-B09: disconnect during startup login preserves the saved owner of legacy tracks', async () => {
  const owner = { url: 'https://a.example', username: 'alice', connected: false };
  let started, settle;
  const ready = new Promise((resolve) => { started = resolve; });
  const f = connectionFixture({
    db: storage([['vt_music_subsonic_config', owner]]),
    library: { tracks: [{ ...track, source: 'subsonic', id: 'subsonic_old' }] },
    fetch: async () => {
      started();
      return new Promise((resolve) => { settle = () => resolve(f.reply()); });
    },
  });
  const pending = f.store.getState().connect(owner.url, owner.username, 'secret');
  await ready;
  await f.store.getState().disconnect();
  settle();
  assert.equal(await pending, false);
  assert.equal(f.db.data.get('vt_music_subsonic_config').url, owner.url);
  assert.equal(f.db.data.get('vt_music_subsonic_config').username, owner.username);
});

function lyricsFixture(options = {}) {
  const db = options.db ?? storage([
    ['vt_music_lyrics_translation_enabled', false], ['vt_music_lyrics_fallback_sources', false],
  ]);
  const parsers = load('services/lyrics/parsers.ts', {});
  const { useLyricsStore } = load('stores/useLyricsStore.ts', {
    'idb-keyval': db,
    '../services/lrclibService': { LRCLibService: { parseLRC: parsers.parseLrc,
      findActiveLineIndex: (lines, time) => lines.filter((line) => line.time <= time).length - 1 } },
    '../services/translationService': { TranslationService: { translateLyrics: options.translate ?? (async () => assert.fail('Unexpected translation')) } },
    '../services/lyrics/onlineLyrics': { findOnlineLyrics: options.find ?? (async () => null) },
    './useLibraryStore': { useLibraryStore: { getState: () => ({ attachLrcToTrack: async () => {} }) } },
  });
  return useLyricsStore;
}

test('D10-B02: the first lyric request waits for saved settings and does not start disabled services', async () => {
  let release;
  const db = storage([['vt_music_lyrics_fallback_sources', false]]);
  const originalGet = db.get;
  db.get = (key) => key === 'vt_music_lyrics_translation_enabled'
    ? new Promise((resolve) => { release = () => resolve(false); }) : originalGet(key);
  let searches = 0;
  const store = lyricsFixture({ db, find: async (_track, fallbacks) => {
    searches++;
    assert.equal(fallbacks, false);
    return { parsedLines: [{ time: 1, text: 'Hello' }] };
  } });
  const pending = store.getState().fetchLyricsForTrack(track);
  assert.equal(searches, 0);
  release();
  await pending;
  assert.equal(searches, 1);
  assert.equal(store.getState().isTranslationEnabled, false);
});

test('D10-B02: loading settings cannot overwrite a newer user choice', async () => {
  let release;
  const db = storage();
  db.get = (key) => key === 'vt_music_lyrics_translation_enabled'
    ? new Promise((resolve) => { release = () => resolve(true); }) : Promise.resolve(true);
  const store = lyricsFixture({ db });
  const pending = store.getState().initLyricsSettings();
  await store.getState().setTranslationEnabled(false);
  await store.getState().setUseFallbackSources(false);
  release();
  await pending;
  assert.equal(store.getState().isTranslationEnabled, false);
  assert.equal(store.getState().useFallbackSources, false);
});

test('D10-B03: translation cache preserves the current line and word timing', async () => {
  let calls = 0;
  const { TranslationService } = load('services/translationService.ts', {}, {
    fetch: async () => {
      calls++;
      return { ok: true, json: async () => [[['Xin chào', 'Hello']], null, 'en'] };
    },
  });
  await TranslationService.translateLyrics([{ time: 1, text: 'Hello', words: [{ time: 1, end: 2, text: 'Hello' }] }]);
  const lines = [{ time: 99, text: 'Hello', duration: 8, words: [{ time: 99, end: 101, text: 'Hello' }] }];
  const second = await TranslationService.translateLyrics(lines);
  assert.equal(calls, 2); // probe + target, only for the first request
  assert.equal(second.translatedLines[0].time, 99);
  assert.equal(second.translatedLines[0].duration, 8);
  assert.equal(second.translatedLines[0].words, lines[0].words);
  assert.equal(second.translatedLines[0].translation, 'Xin chào');
});

test('D10-B03: an unsuccessful target translation is retried rather than cached empty', async () => {
  let calls = 0;
  const { TranslationService } = load('services/translationService.ts', {}, {
    console: { warn() {} },
    fetch: async () => {
      calls++;
      return { ok: calls !== 2, json: async () => [[['Xin chào', 'Hello']], null, 'en'] };
    },
  });
  const lines = [{ time: 1, text: 'Hello' }];
  await TranslationService.translateLyrics(lines);
  const result = await TranslationService.translateLyrics(lines);
  assert.equal(calls, 4);
  assert.equal(result.translatedLines[0].translation, 'Xin chào');
});

test('D10-B04: editing the end of an LRC of the same length invalidates its cached translation', async () => {
  const store = lyricsFixture({
    db: storage([['vt_music_lyrics_translation_enabled', true]]),
    translate: async (lines) => ({ translatedLines: lines.map((line) => ({ ...line, translation: 'dịch' })) }),
  });
  const prefix = '[00:01.00]' + 'a'.repeat(80);
  await store.getState().fetchLyricsForTrack({ ...track, localLrcText: prefix + 'FIRST' });
  await store.getState().fetchLyricsForTrack({ ...track, localLrcText: prefix + 'OTHER' });
  assert.equal(store.getState().lyricsData.syncedLyrics, prefix + 'OTHER');
  assert.ok(store.getState().lyricsData.parsedLines[0].text.endsWith('OTHER'));
});

test('D10-B05: lyric cache distinguishes recording duration, album and fallback setting', async () => {
  let searches = 0;
  const store = lyricsFixture({ find: async (item) => {
    searches++;
    return { parsedLines: [], duration: item.duration, albumName: item.album };
  } });
  await store.getState().fetchLyricsForTrack({ ...track, duration: 180 });
  await store.getState().fetchLyricsForTrack({ ...track, duration: 300 });
  assert.equal(store.getState().lyricsData.duration, 300);
  await store.getState().fetchLyricsForTrack({ ...track, duration: 300, album: 'Live' });
  await store.getState().setUseFallbackSources(true);
  await store.getState().fetchLyricsForTrack({ ...track, duration: 300, album: 'Live' });
  assert.equal(searches, 4);
  await store.getState().fetchLyricsForTrack({ ...track, duration: 300, album: 'Live' });
  assert.equal(searches, 4);
});

test('D10-B07: marking a channel unplayed resets its positions, including after reopening and playback', async () => {
  const db = storage();
  const f = podcastFixture(db);
  await f.state().initPodcasts();
  const channel = f.state().channels[0];
  const episode = channel.episodes[0];
  await f.state().saveEpisodePosition(episode.id, 120, 180);
  await f.state().markChannelPlayed(channel.id, true);
  await f.state().markChannelPlayed(channel.id, false);
  assert.equal(db.data.get('vt_music_podcast_progress_' + episode.id).position, 0);
  const reopened = podcastFixture(db);
  await reopened.state().initPodcasts();
  const item = reopened.state().channels[0].episodes[0];
  assert.equal(item.playbackPosition, 0);
  assert.equal(item.isCompleted, false);
  const playing = reopened.state().playEpisode(item);
  assert.equal(reopened.plays[0].startAt, 0);
  reopened.plays[0].resolve();
  await playing;
});

test('D10-B08: denied storage does not prevent audio output store loading or changing settings', () => {
  const { useAudioOutputStore } = load('stores/useAudioOutputStore.ts', { react: { useEffect() {} } }, {
    localStorage: { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } },
  });
  assert.equal(useAudioOutputStore.getState().exclusiveEnabled, false);
  assert.equal(useAudioOutputStore.getState().endpointId, '');
  useAudioOutputStore.getState().setExclusiveEnabled(true);
  useAudioOutputStore.getState().setEndpointId('device');
  assert.equal(useAudioOutputStore.getState().exclusiveEnabled, true);
  assert.equal(useAudioOutputStore.getState().endpointId, 'device');
});

test('D10-B01: remounting the player keeps a muted engine silent and preserves the saved level', () => {
  const f = playerFixture();
  f.player.setVolume(0.35);
  f.player.toggleMute();
  assert.equal(f.engineVolume(), 0);
  f.player.initAudioListeners();
  assert.equal(f.state().isMuted, true);
  assert.equal(f.engineVolume(), 0);
  f.player.toggleMute();
  assert.equal(f.engineVolume(), 0.35);
});

test('B01: Pause while opening a source prevents autoplay and allows Resume', async () => {
  const f = playerFixture();
  const pending = f.player.playTrack(track);
  await f.opening;
  f.player.pause();
  f.resolveUrl();
  await pending;
  f.audio.onplay({ isTrusted: true });
  assert.equal(f.plays(), 0);
  assert.equal(f.state().isPlaying, false);
  assert.equal(f.state().isLoading, false);
  await f.player.resume();
  assert.equal(f.plays(), 1);
  assert.equal(f.state().isPlaying, true);
});

test('B01: Pause also cancels a pending Resume before the URL resolves', async () => {
  const f = playerFixture();
  const pending = f.player.resume();
  await f.opening;
  f.player.pause();
  f.resolveUrl();
  await pending;
  assert.equal(f.plays(), 0);
  assert.equal(f.state().isPlaying, false);
  assert.equal(f.state().isLoading, false);
});

test('B06: full media duration is counted without counting a pause, seek, or extra play', async () => {
  const f = playerFixture();
  const pending = f.player.playTrack(track);
  await f.opening;
  f.resolveUrl();
  await pending;
  for (let second = 1; second <= 31; second++) f.tick(second);
  f.player.pause();
  f.tick(31);
  await f.player.resume();
  f.player.seek(61);
  for (let second = 62; second <= 180; second++) f.tick(second);
  f.player.pause();
  assert.equal(f.stats().totalPlays, 1);
  assert.equal(f.stats().totalSeconds, 150);
  await f.flushStats();
});

test('B03: failed library transaction rejects, preserves old disk data, and can be retried', async () => {
  let disk = { tracks: [track], playlists: [] };
  let fail = true;
  const { useLibraryStore, flushLibrary } = load('stores/useLibraryStore.ts', {
    '../services/backup': { applyBackup() {} }, '../services/smartRules': { isCustomSmartId: () => false },
    '../services/libraryRecords': {
      loadLibraryRecords: async () => structuredClone(disk),
      writeLibraryRecords: async (_, next) => {
        if (fail) throw new DOMException('Storage is full', 'QuotaExceededError');
        disk = structuredClone(next);
      },
    },
    '../services/metadataService': { MetadataService: { needsEnrichment: () => false } },
    '../services/audioStorage': {},
    './useQueueStore': {}, './usePlayerStore': {}, './usePodcastStore': {}, './useStatsStore': {},
    './usePrefsStore': load('stores/usePrefsStore.ts', {}),
    '../services/coverStore': {}, '../utils/libraryGroups': {},
  }, { console: { warn() {} } });
  const state = useLibraryStore.getState;
  await state().initLibrary();
  const saving = state().updateTrackMetadata('a', { title: 'Edited' });
  await Promise.all([
    assert.rejects(saving, { name: 'QuotaExceededError' }),
    assert.rejects(flushLibrary(), { name: 'QuotaExceededError' }),
  ]);
  assert.equal(disk.tracks[0].title, 'A');
  assert.ok(state().saveError);
  fail = false;
  await flushLibrary();
  assert.equal(disk.tracks[0].title, 'Edited');
  assert.equal(state().saveError, null);
});

test('A02: albums group by name across artists, and album actions use that group', async () => {
  const groups = load('utils/libraryGroups.ts', { './trackMedia': { hasTrackCover: () => false } });
  const tracks = [
    { ...track, id: 'one', album: 'Tuyển tập', artist: 'Artist One', albumArtist: 'First', trackNumber: 2 },
    { ...track, id: 'two', album: ' TUYỂN TẬP ', artist: 'Artist Two', albumArtist: 'Second', trackNumber: 1 },
    { ...track, id: 'three', album: 'Tuyển tập', artist: 'Artist One', albumArtist: 'Third', trackNumber: 3 },
    { ...track, id: 'other', album: 'Riêng' },
  ];
  const albums = groups.groupAlbums(tracks);
  assert.equal(albums.length, 2);
  assert.deepEqual(Array.from(albums[0].tracks, ({ id }) => id), ['two', 'one', 'three']);
  assert.equal(albums[0].artist, null);
  assert.equal(albums[1].artist, track.artist);

  const { useLibraryStore } = load('stores/useLibraryStore.ts', {
    '../services/backup': { applyBackup() {} }, '../services/smartRules': { isCustomSmartId: () => false },
    '../services/libraryRecords': {}, '../services/metadataService': {}, '../services/audioStorage': {},
    './useQueueStore': {}, './usePlayerStore': {}, './usePodcastStore': {}, './useStatsStore': {},
    './usePrefsStore': load('stores/usePrefsStore.ts', {}),
    '../services/coverStore': {}, '../utils/libraryGroups': groups,
  });
  let removed;
  useLibraryStore.setState({ tracks, removeTracks: async (ids) => { removed = ids; } });
  useLibraryStore.getState().openAlbum(' Tuyển tập ');
  assert.deepEqual({ ...useLibraryStore.getState().browseTarget }, { type: 'album', album: 'Tuyển tập' });
  await useLibraryStore.getState().removeAlbum('TUYỂN TẬP');
  assert.deepEqual(Array.from(removed), ['one', 'two', 'three']);
});

function podcastFixture(db, globals = {}) {
  const plays = [];
  const { usePodcastStore, podcastUnplayedCount } = load('stores/usePodcastStore.ts', {
    'idb-keyval': db,
    './usePrefsStore': load('stores/usePrefsStore.ts', {}),
    './useQueueStore': { useQueueStore: { getState: () => ({ setQueue() {} }) } },
    './usePlayerStore': {
      usePlayerStore: { getState: () => ({
        playTrack: (item, autoplay, startAt) => new Promise((resolve) => {
          plays.push({ id: item.id, autoplay, startAt, resolve });
        }),
        seek: () => assert.fail('Podcast sought outside its own playback request'),
      }) },
    },
  }, globals);
  return { state: usePodcastStore.getState, plays, countUnplayed: podcastUnplayedCount };
}

test('B02/B04: latest position belongs to its own request, even when completion is out of order', async () => {
  const db = storage();
  const { state, plays } = podcastFixture(db);
  await state().initPodcasts();
  const [first, second] = state().channels[0].episodes;
  await Promise.all([
    state().saveEpisodePosition(first.id, 75, 120),
    state().saveEpisodePosition(second.id, 12),
  ]);
  const selected = state().channels.find(({ id }) => id === state().selectedChannelId);
  assert.equal(selected.episodes[0].playbackPosition, 75);
  assert.equal(selected.episodes[0].duration, 120);
  assert.equal(db.data.get('vt_music_podcast_progress_' + first.id).position, 75);
  assert.equal(db.data.get('vt_music_podcast_progress_' + second.id).position, 12);
  const older = state().playEpisode(first);
  const newer = state().playEpisode(second);
  assert.equal(plays[0].startAt, 75);
  assert.equal(plays[1].startAt, 12);
  plays[1].resolve();
  await newer;
  plays[0].resolve();
  await older;
});

test('B05: deleting all podcast channels stays empty after a new initialization', async () => {
  const db = storage();
  const { state } = podcastFixture(db);
  await state().initPodcasts();
  assert.equal(state().channels.length, 2);
  for (const channel of state().channels) await state().removePodcastChannel(channel.id);
  const reopened = podcastFixture(db).state;
  await reopened().initPodcasts();
  assert.equal(reopened().channels.length, 0);
  assert.equal(reopened().selectedChannelId, null);
});

test('B07: cached cover misses recover when the variants are saved', async () => {
  const db = storage();
  const { CoverStore } = load('services/coverStore.ts', { 'idb-keyval': db });
  const bytes = new Uint8Array([1, 2, 3]);
  const { createHash } = require('node:crypto');
  const id = 'cv_' + createHash('sha1').update(bytes).digest('hex');
  assert.equal(await CoverStore.load(id, 'thumb'), '');
  assert.equal(await CoverStore.load(id, 'full'), '');
  await CoverStore.saveBytes(bytes);
  assert.match(await CoverStore.load(id, 'thumb'), /^blob:/);
  assert.match(await CoverStore.load(id, 'full'), /^blob:/);

  const otherBytes = new Uint8Array([4, 5, 6]);
  const otherId = 'cv_' + createHash('sha1').update(otherBytes).digest('hex');
  await Promise.all([CoverStore.saveBytes(otherBytes), CoverStore.load(otherId, 'thumb')]);
  assert.match(await CoverStore.load(otherId, 'thumb'), /^blob:/);
});

test('B08: RSS duration, stable ID, duplicate detection, and abort', async () => {
  const entries = [{ guid: 'episode-1', duration: '1:02:03' }, { guid: 'episode-2' }];
  const items = entries.map((entry) => ({
    querySelector(selector) {
      if (selector === 'enclosure') return { getAttribute: () => entry.guid + '.mp3' };
      if (selector === 'guid') return { textContent: entry.guid };
      if (selector === 'itunes\\:duration') return { textContent: entry.duration };
      return null;
    },
  }));
  let stalledSignal;
  const db = storage();
  const { state } = podcastFixture(db, {
    AbortSignal: { any: AbortSignal.any, timeout: () => AbortSignal.timeout(100) },
    DOMParser: class {
      parseFromString(text) {
        return {
          querySelector: (selector) => selector === 'channel' && text !== 'bad' ? { querySelector: () => null } : null,
          querySelectorAll: () => items,
        };
      }
    },
    fetch: async (url, { signal }) => {
      if (url.endsWith('/stall') || url.endsWith('/timeout')) {
        stalledSignal = signal;
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      }
      return { ok: true, url, text: async () => url.endsWith('/bad') ? 'bad' : 'rss' };
    },
  });
  const url = 'https://example.invalid/feed';
  assert.equal(await state().addPodcastFeed(url), true);
  const { id, episodes } = state().channels[0];
  assert.equal(episodes[0].duration, 3723);
  assert.equal(episodes[1].duration, 0);
  assert.equal(await state().addPodcastFeed(url + '#duplicate'), false);
  await state().saveEpisodePosition(episodes[0].id, 50);
  await state().removePodcastChannel(id);
  assert.equal(await state().addPodcastFeed(url), true);
  assert.equal(state().channels[0].episodes[0].id, episodes[0].id);
  assert.equal(state().channels[0].episodes[0].playbackPosition, 50);
  assert.equal(await state().addPodcastFeed('https://example.invalid/bad'), false);
  const pending = state().addPodcastFeed('https://example.invalid/stall');
  await Promise.resolve();
  assert.ok(stalledSignal);
  state().cancelPodcastFeed();
  assert.equal(await pending, false);
  assert.equal(stalledSignal.aborted, true);
  assert.equal(state().isLoading, false);
  const keepAlive = setTimeout(() => {}, 1_000);
  try {
    assert.equal(await state().addPodcastFeed('https://example.invalid/timeout'), false);
    assert.match(state().error, /quá thời gian/);
  } finally {
    clearTimeout(keepAlive);
  }
});

test('F04: a mounted cover stays available across cache eviction and receives only its own notifications', async () => {
  let reads = 0;
  const blob = new Blob(['image']);
  const { CoverStore } = load('services/coverStore.ts', {
    'idb-keyval': {
      createStore: () => ({}),
      get: async () => { reads++; return blob; },
    },
  });
  let notifications = 0;
  const release = CoverStore.subscribe('visible', 'thumb', () => { notifications++; });
  const url = await CoverStore.load('visible', 'thumb');
  for (let i = 0; i < 620; i++) await CoverStore.load('cover-' + i, 'thumb');
  assert.equal(CoverStore.peek('visible', 'thumb'), url);
  assert.equal(await CoverStore.load('visible', 'thumb'), url);
  assert.equal(notifications, 1);
  assert.equal(reads, 621);
  assert.equal(CoverStore.peek('cover-0', 'thumb'), '');
  release();
});

test('F01: a desktop scan sends a metadata descriptor and only reads bytes for an offline copy', async () => {
  let offline = false;
  let metadataReads = 0;
  let fullReads = 0;
  const file = {
    name: 'test.wav', path: 'D:/test.wav', size: 500 * 1024 * 1024,
    mtimeMs: 100, ctimeMs: 101, isAudio: true, isLyric: false,
  };
  const { importScannedMusic } = load('utils/fileScanner.ts', {
    '../services/audioStorage': {
      AudioStorage: {
        isOfflineCopyEnabled: () => offline,
        canStreamFromDisk: () => true,
      },
      getStandardMimeType: () => 'audio/wav',
    },
  }, {
    setTimeout, File,
    window: { electronAPI: {
      readKnownLibraryFile: async (token, path) => {
        assert.equal(token, 'scan-token');
        assert.equal(path, file.path);
        fullReads++;
        return new ArrayBuffer(44);
      },
      readAudioMetadata: async (path, token) => {
        assert.equal(token, 'scan-token');
        assert.equal(path, file.path);
        metadataReads++;
        return { ...file, metadata: { common: {}, format: { sampleRate: 48000 } } };
      },
    } },
  });
  const scan = { token: 'scan-token', files: [file], errors: [] };
  await importScannedMusic(scan, async ([input], options) => {
    assert.equal(input.native.metadata.format.sampleRate, 48000);
    assert.ok(options.scanFingerprints.has(file.path));
  });
  assert.equal(metadataReads, 1);
  assert.equal(fullReads, 0);
  offline = true;
  await importScannedMusic(scan, async ([input]) => {
    assert.ok(input instanceof File);
    assert.equal(input.size, 44);
  });
  assert.equal(metadataReads, 1);
  assert.equal(fullReads, 1);
});

test('F05: lossy metadata is reused and a changed file is rechecked once', async () => {
  let reads = 0;
  let mtimeMs = 1;
  const size = 500;
  const { MetadataService } = load('services/metadataService.ts', {
    './audioHeaderParser': {},
    './audioStorage': {},
    './metadataParser': {},
    './coverStore': {},
  }, {
    window: { electronAPI: {
      getMediaFileStamp: async () => JSON.stringify([size, mtimeMs, mtimeMs]),
      readAudioMetadata: async () => {
        reads++;
        return {
          size, mtimeMs, ctimeMs: mtimeMs,
          metadata: { common: {}, format: { container: 'MPEG', codec: 'MP3', sampleRate: 44100, numberOfChannels: 2 } },
        };
      },
    } },
  });
  const local = { ...track, source: 'local', album: 'Album chưa rõ', path: 'D:/test.mp3' };
  const [first, second] = await Promise.all([MetadataService.enrichTrack(local), MetadataService.enrichTrack(local)]);
  assert.equal(first, second);
  assert.equal(first.metadataCheck.bitDepth, 'not-applicable');
  assert.equal(await MetadataService.enrichForPlayback(first), first);
  assert.equal(reads, 1);
  mtimeMs = 2;
  const modified = await MetadataService.enrichForPlayback(first);
  assert.equal(modified.metadataCheck.fileStamp, JSON.stringify([size, 2, 2]));
  assert.equal(reads, 2);
});

test('C01: crossfade rules skip same album sequences, repeats and streams, and cap short tracks', () => {
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const { decideCrossfade, isSameAlbumSequence } = load('utils/crossfade.ts', {});
  const song = (id, extra = {}) => ({ id, title: id, artist: 'X', album: 'Live', duration: 200, source: 'local', ...extra });
  assert.deepEqual(plain(decideCrossfade(song('a'), song('b', { album: 'Other' }), 0)), { ok: false, reason: 'off' });
  assert.deepEqual(plain(decideCrossfade(song('a'), song('a'), 5)), { ok: false, reason: 'same-track' });
  assert.deepEqual(plain(decideCrossfade(song('a', { trackNumber: 3 }), song('b', { trackNumber: 4 }), 5)), { ok: false, reason: 'same-album' });
  // Same album but not the following number (shuffle): a fade is fine.
  assert.equal(isSameAlbumSequence(song('a', { trackNumber: 3 }), song('b', { trackNumber: 9 })), false);
  assert.deepEqual(plain(decideCrossfade(song('a', { trackNumber: 3 }), song('b', { trackNumber: 9 }), 5)), { ok: true, seconds: 5 });
  assert.deepEqual(plain(decideCrossfade(song('a'), song('b', { album: 'B', source: 'podcast' }), 5)), { ok: false, reason: 'stream' });
  assert.deepEqual(plain(decideCrossfade(song('a'), song('b', { album: 'B', duration: 6 }), 5)), { ok: true, seconds: 3 });
  assert.deepEqual(plain(decideCrossfade(song('a', { duration: 0 }), song('b', { album: 'B' }), 5)), { ok: false, reason: 'unknown-length' });
});

test('C02: equal-power curves keep constant power and end exactly at 0 and 1', () => {
  const { equalPowerCurves } = load('utils/crossfade.ts', {}, { Float32Array, Math });
  const { fadeOut, fadeIn } = equalPowerCurves(65);
  assert.equal(fadeOut[0], 1);
  assert.equal(fadeIn[0], 0);
  assert.equal(fadeOut[64], 0);
  assert.equal(fadeIn[64], 1);
  for (let i = 0; i < 65; i++) assert.ok(Math.abs(fadeOut[i] ** 2 + fadeIn[i] ** 2 - 1) < 1e-6);
});

function sine(rate, seconds, dbfs, hz = 1000) {
  const out = new Float32Array(Math.round(rate * seconds));
  const amp = 10 ** (dbfs / 20);
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
  return out;
}
const ebu = () => load('services/loudness/ebur128.ts', {}, { Float32Array, Float64Array, Math });

test('L01: K-weighting matches the BS.1770 table at 48 kHz', () => {
  const [shelf, hp] = ebu().kWeighting(48000);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} vs ${b}`);
  near(shelf.b0, 1.53512485958697); near(shelf.b1, -2.69169618940638); near(shelf.b2, 1.19839281085285);
  near(shelf.a1, -1.69065929318241); near(shelf.a2, 0.73248077421585);
  near(hp.a1, -1.99004745483398); near(hp.a2, 0.99007225036621);
});

test('L02: EBU Tech 3341 sines measure −23 LUFS, the relative gate drops quiet parts, silence is null', () => {
  const { LoudnessMeter } = ebu();
  for (const rate of [44100, 48000, 96000]) {
    const tone = sine(rate, 10, -23);
    const meter = new LoudnessMeter(rate, 2);
    // Fed in uneven slices, as the background analysis does.
    for (let at = 0; at < tone.length; at += 12345) meter.process([tone, tone], at, Math.min(tone.length, at + 12345));
    const { integratedLufs, samplePeak } = meter.result();
    assert.ok(Math.abs(integratedLufs + 23) < 0.1, `rate ${rate}: ${integratedLufs}`);
    assert.ok(Math.abs(samplePeak - 10 ** (-23 / 20)) < 1e-3);
  }
  const rate = 48000;
  const quiet = sine(rate, 5, -36), loud = sine(rate, 10, -23);
  const meter = new LoudnessMeter(rate, 2);
  for (const part of [quiet, loud, quiet]) meter.process([part, part]);
  assert.ok(Math.abs(meter.result().integratedLufs + 23) < 0.2, String(meter.result().integratedLufs));
  const silent = new LoudnessMeter(rate, 2);
  const zero = new Float32Array(rate * 2);
  silent.process([zero, zero]);
  assert.equal(silent.result().integratedLufs, null);
});

test('L03: gain reaches the target, follows ReplayGain tags, and never clips the peak', () => {
  const { normalizationGainDb, combinedLoudness } = ebu();
  assert.equal(normalizationGainDb({ targetLufs: -14, lufs: -8 }), -6);
  assert.equal(normalizationGainDb({ targetLufs: -14, tagGainDb: -7.5 }), -3.5);
  // A quiet track wants +10 dB but its peak at −4 dBFS allows only +4 dB.
  assert.ok(Math.abs(normalizationGainDb({ targetLufs: -14, lufs: -24, peak: 10 ** (-4 / 20) }) - 4) < 1e-9);
  assert.equal(normalizationGainDb({ targetLufs: -14 }), null);
  assert.ok(Math.abs(combinedLoudness([{ lufs: -10, blocks: 100 }, { lufs: -10, blocks: 50 }]) + 10) < 1e-9);
});

const peqGlobals = { Math, Number, String, RegExp, Set, Error, Promise, Date };
const biquad = () => load('services/peq/biquad.ts', {}, peqGlobals);
const apo = () => load('services/peq/apo.ts', { './biquad': biquad() }, peqGlobals);
const HD600 = `Preamp: -6.3 dB
Filter 1: ON LSC Fc 105 Hz Gain 6.5 dB Q 0.70
Filter 2: ON PK Fc 125 Hz Gain -2.7 dB Q 0.55
Filter 3: ON PK Fc 8445 Hz Gain 3.3 dB Q 1.61
Filter 6: ON HSC Fc 10000 Hz Gain -3.1 dB Q 0.70
`;

test('P01: cookbook filters hit their gain at the defining frequencies', () => {
  const { bandCoefficients, magnitudeDb } = biquad();
  const at = (band, freq) => magnitudeDb(bandCoefficients({ enabled: true, gain: 0, q: 0.707, ...band }, 48000), freq, 48000);
  const near = (a, b, tol = 0.05) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);
  near(at({ type: 'peak', freq: 1000, gain: 6, q: 1.4 }, 1000), 6);
  near(at({ type: 'peak', freq: 1000, gain: 6, q: 1.4 }, 20), 0);
  near(at({ type: 'lowshelf', freq: 100, gain: 6 }, 10), 6, 0.1);
  near(at({ type: 'lowshelf', freq: 100, gain: 6 }, 100), 3, 0.1);
  near(at({ type: 'highshelf', freq: 8000, gain: -4 }, 20000), -4, 0.3);
  near(at({ type: 'lowpass', freq: 5000 }, 5000), -3.01, 0.05);
  near(at({ type: 'highpass', freq: 80 }, 80), -3.01, 0.05);
  near(at({ type: 'bandpass', freq: 2000, q: 2 }, 2000), 0);
  assert.ok(at({ type: 'notch', freq: 60, q: 5 }, 60) < -60);
  // A band set above Nyquist stays finite (clamped below fs/2).
  assert.ok(Number.isFinite(at({ type: 'peak', freq: 23000, gain: 3, q: 1 }, 10000)));
});

test('P02: an AutoEQ ParametricEQ.txt imports, and its export imports back to the same EQ', () => {
  const { parseApo, exportApo, presetNameFromFile, bandwidthToQ } = apo();
  const parsed = parseApo(HD600);
  assert.equal(parsed.preamp, -6.3);
  assert.equal(parsed.bands.length, 4);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.bands[0])), { enabled: true, type: 'lowshelf', freq: 105, gain: 6.5, q: 0.7 });
  assert.equal(parsed.bands[3].type, 'highshelf');
  assert.deepEqual(parsed.warnings.length, 0);
  const again = parseApo(exportApo(parsed.preamp, parsed.bands));
  assert.equal(JSON.stringify(again.bands), JSON.stringify(parsed.bands));
  assert.equal(again.preamp, parsed.preamp);
  assert.equal(presetNameFromFile(String.raw`C:\EQ\Sennheiser HD 600 ParametricEQ.txt`), 'Sennheiser HD 600');
  assert.ok(Math.abs(bandwidthToQ(1) - 1.4142) < 1e-3);
});

test('P03: APO import warns about stages and filters it cannot play, and rejects other files', () => {
  const { parseApo } = apo();
  const result = parseApo([
    'Device: Speakers', 'Channel: L', 'Preamp: -3 dB', 'Preamp: -1 dB',
    'Filter 1: ON PK Fc 1000 Hz Gain 3 dB BW Oct 1',
    'Filter 2: ON AP Fc 500 Hz Q 1',
    'Filter 3: OFF PK Fc 2000 Hz Gain 3 dB Q 1',
    'Filter 4: ON LPQ Fc 15000 Hz',
    'Filter 5: ON PK Fc 99999 Hz Gain 50 dB Q 1',
  ].join('\n'));
  assert.equal(result.preamp, -4);
  assert.equal(result.bands.length, 3);
  assert.ok(Math.abs(result.bands[0].q - 1.4142) < 1e-3);
  assert.equal(result.bands[1].q, 0.707);
  assert.equal(result.bands[2].freq, 24000);
  assert.equal(result.bands[2].gain, 30);
  assert.ok(result.warnings.some((w) => w.includes('Device') && w.includes('Channel')));
  assert.ok(result.warnings.some((w) => w.includes('"AP"')));
  assert.ok(result.warnings.some((w) => w.includes('giới hạn')));
  assert.throws(() => parseApo('GraphicEQ: 20 0; 40 1'), /không phải/);
  assert.throws(() => parseApo('hello world'));
});

test('A01: AutoEQ index parses parenthesised paths, builds safe URLs, ranks and caches', async () => {
  const autoeq = load('services/peq/autoeq.ts', {}, { ...peqGlobals, fetch: undefined });
  const INDEX = [
    '# Index', '',
    '- [Sennheiser HD 600](./Rtings/Bruel%20&%20Kjaer%205128%20over-ear/Sennheiser%20HD%20600) by Rtings on Bruel & Kjaer 5128',
    '- [Sennheiser HD 600](./oratory1990/over-ear/Sennheiser%20HD%20600) by oratory1990',
    '- [Sennheiser HD 600 (2020)](./crinacle/GRAS%2043AG-7%20over-ear/Sennheiser%20HD%20600%20(2020)) by crinacle on GRAS 43AG-7',
    '- [Koss KSC75 (HD 600 pads)](./Filk/over-ear/Koss%20KSC75%20(HD%20600%20pads)) by Filk',
  ].join('\n');
  const entries = autoeq.parseIndex(INDEX);
  assert.equal(entries.length, 4);
  assert.equal(entries[2].path, 'crinacle/GRAS%2043AG-7%20over-ear/Sennheiser%20HD%20600%20(2020)');
  assert.equal(entries[2].rig, 'GRAS 43AG-7');
  assert.equal(autoeq.parametricEqUrl(entries[1], 'https://x'), 'https://x/oratory1990/over-ear/Sennheiser%20HD%20600/Sennheiser%20HD%20600%20ParametricEQ.txt');
  for (const path of ['../secret', 'a//b', 'a/./b', 'a/b?x', 'a/%2e%2e/b']) {
    assert.equal(autoeq.parametricEqUrl({ name: 'x', source: 'y', path }), null, path);
  }
  const hits = autoeq.searchIndex(entries, 'hd-600');
  assert.equal(hits.map((e) => e.source).join(), 'oratory1990,Rtings,crinacle,Filk');

  let saved, calls = 0, online = true, clock = 1_000;
  const response = (text) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => text });
  const fetcher = async (url) => { calls++; if (!online) throw new Error('offline'); return response(url.endsWith('INDEX.md') ? INDEX : HD600); };
  const cache = { load: async () => saved, save: async (value) => { saved = value; } };
  const client = new autoeq.AutoEqClient(cache, fetcher, () => clock);
  assert.equal((await client.search('hd 600')).length, 4);
  assert.equal(calls, 1);
  // A week later and offline: the stale copy still answers.
  clock += 8 * 24 * 3600 * 1000; online = false;
  const offline = new autoeq.AutoEqClient(cache, fetcher, () => clock);
  assert.equal((await offline.search('ksc75'))[0].source, 'Filk');
  online = true;
  assert.match(await client.parametricEq(entries[1]), /Preamp: -6.3 dB/);
  const empty = new autoeq.AutoEqClient({ load: async () => undefined, save: async () => {} }, async () => { throw new Error('offline'); });
  await assert.rejects(() => empty.search('hd600'), /Internet/);
});

const qGlobals = { Math, Float64Array, Float32Array, Uint32Array, Uint8Array, Array, Number, Error, Infinity, performance };
const quality = () => {
  const fftMod = load('services/quality/fft.ts', {}, qGlobals);
  const analyzer = load('services/quality/analyzer.ts', { './fft': fftMod }, qGlobals);
  const verdict = load('services/quality/verdict.ts', { './analyzer': analyzer }, qGlobals);
  return { fftMod, analyzer, verdict };
};
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
const quantize = (x, bits) => Math.round(x * 2 ** (bits - 1)) / 2 ** (bits - 1);
/** Equally spaced (jittered) random-phase sines from 50 Hz up to `topHz`. */
function tones(rate, seconds, topHz, seed, amp = 0.004) {
  const rand = rng(seed);
  const n = Math.round(rate * seconds);
  const out = new Float64Array(n);
  for (let f = 50; f < topHz; f += 50) {
    const hz = f + rand() * 20, phase = rand() * 2 * Math.PI, w = (2 * Math.PI * hz) / rate;
    for (let i = 0; i < n; i++) out[i] += amp * Math.sin(w * i + phase);
  }
  return out;
}
function analyse(channels, rate, bits) {
  const { analyzer, verdict } = quality();
  const a = new analyzer.QualityAnalyzer(channels.map((c) => Float32Array.from(c, (x) => quantize(x, bits))), rate, bits, false);
  while (a.step(50) < 1);
  const m = a.finish();
  const evidence = verdict.evaluate(m);
  return { m, evidence, ...verdict.decide(m, evidence) };
}

test('Q01: FFT matches a direct DFT and splits two real channels', () => {
  const { fftMod } = quality();
  const n = 16, l = Array.from({ length: n }, (_, i) => Math.sin(i * 0.7) + 0.3), r = Array.from({ length: n }, (_, i) => Math.cos(i * 1.9));
  const re = Float64Array.from(l), im = Float64Array.from(r);
  fftMod.fft(re, im);
  const out = () => new Float64Array(n / 2 + 1);
  const [a, b, c, d] = [out(), out(), out(), out()];
  fftMod.splitTwoReal(re, im, a, b, c, d);
  for (let k = 0; k <= n / 2; k++) {
    let lr = 0, li = 0, rr = 0, ri = 0;
    for (let t = 0; t < n; t++) {
      const ang = (-2 * Math.PI * k * t) / n;
      lr += l[t] * Math.cos(ang); li += l[t] * Math.sin(ang);
      rr += r[t] * Math.cos(ang); ri += r[t] * Math.sin(ang);
    }
    for (const [x, y] of [[a[k], lr], [b[k], li], [c[k], rr], [d[k], ri]]) assert.ok(Math.abs(x - y) < 1e-9);
  }
});

test('Q02: full-band 16-bit audio is genuine lossless with its real bit depth', () => {
  const rand = rng(7);
  const noise = () => Float64Array.from({ length: 44100 * 5 }, () => (rand() - 0.5) * 0.3);
  const r = analyse([noise(), noise()], 44100, 16);
  assert.equal(r.verdict, 'genuine', JSON.stringify(r.evidence));
  assert.equal(r.confidence, 'high');
  assert.ok(r.m.cutoffHz >= 21500);
  assert.equal(r.m.realBits, 16);
});

test('Q03: a 16 kHz lid with joint-stereo treble is a transcode, with high confidence', () => {
  // Below 14 kHz the channels differ; above it they are identical, as joint stereo leaves them.
  const lowL = tones(44100, 5, 14000, 2), lowR = tones(44100, 5, 14000, 3);
  const highOnly = tones(44100, 5, 16000, 4);
  const lowOfHigh = tones(44100, 5, 14000, 4);
  const left = lowL.map((x, i) => x + (highOnly[i] - lowOfHigh[i]));
  const right = lowR.map((x, i) => x + (highOnly[i] - lowOfHigh[i]));
  const r = analyse([left, right], 44100, 16);
  assert.ok(Math.abs(r.m.cutoffHz - 16000) <= 200, String(r.m.cutoffHz));
  assert.equal(r.verdict, 'transcoded', JSON.stringify(r.evidence));
  assert.equal(r.confidence, 'high');
  assert.equal(r.evidence.find((e) => e.id === 'stability').status, 'fail');
  assert.equal(r.evidence.find((e) => e.id === 'stereoField').status, 'fail');
});

test('Q04: 96 kHz with nothing above 22 kHz is fake hi-res; padded 24-bit is fake bit depth', () => {
  const hi = analyse([tones(96000, 4, 22000, 5)], 96000, 24);
  assert.equal(hi.verdict, 'fakeHiRes', JSON.stringify(hi.evidence));
  const rand = rng(9);
  const noise = () => Float64Array.from({ length: 44100 * 5 }, () => quantize((rand() - 0.5) * 0.3, 16));
  const padded = analyse([noise(), noise()], 44100, 24);
  assert.equal(padded.m.realBits, 16);
  assert.equal(padded.verdict, 'fakeBitDepth', JSON.stringify(padded.evidence));
});

test('Q05: silence and very short files are inconclusive', () => {
  assert.equal(analyse([new Float64Array(44100 * 5)], 44100, 16).verdict, 'inconclusive');
  const rand = rng(3);
  assert.equal(analyse([Float64Array.from({ length: 44100 }, () => rand() - 0.5)], 44100, 16).verdict, 'inconclusive');
});

test('Q06: real bit depth survives a decoder that scales positive samples by 1/32767', () => {
  const { analyzer } = quality();
  const rand = rng(11);
  const asym = (bits) => Float32Array.from({ length: 44100 * 4 }, () => {
    const s = Math.round((rand() - 0.5) * 0.6 * 32768);
    return bits === 24 ? (s * 256) / 8388608 : s >= 0 ? s / 32767 : s / 32768;
  });
  for (const bits of [16]) {
    const a = new analyzer.QualityAnalyzer([asym(bits), asym(bits)], 44100, bits, false);
    assert.equal(a.finish().realBits, 16);
  }
  // Float data that is not on the integer grid is "not measured", never a fake result.
  const floaty = Float32Array.from({ length: 44100 * 4 }, () => (rand() - 0.5) * 0.3);
  assert.equal(new analyzer.QualityAnalyzer([floaty], 44100, 24, false).finish().realBits, null);
});

const lyricParsers = () => load('services/lyrics/parsers.ts', {}, { Math, Number, String, RegExp });
const plainJson = (value) => JSON.parse(JSON.stringify(value));

test('Y01: LRC keeps line timing and reads enhanced per-word tags', () => {
  const { parseLrc } = lyricParsers();
  const lines = parseLrc([
    '[ti:Song]', '[00:10.00]First line',
    '[00:12.00]<00:12.00>The <00:12.50>club <00:13.00>isn\'t',
    '[00:15.00][00:30.00]Chorus twice',
  ].join('\n'));
  assert.equal(lines.length, 4);
  assert.equal(lines[0].text, 'First line');
  assert.equal(lines[0].words, undefined);
  assert.equal(lines[1].text, "The club isn't");
  assert.deepEqual(plainJson(lines[1].words), [
    { text: 'The', time: 12, end: 12.5, space: true },
    { text: 'club', time: 12.5, end: 13, space: true },
    { text: "isn't", time: 13, end: 15, space: false },
  ]);
  assert.equal(lines.map((l) => l.time).join(), '10,12,15,30');
});

test('Y02: TTML gives word timing, joins syllables, drops background vocals', () => {
  const { parseTtml } = lyricParsers();
  const xml = '<tt><body dur="3:53.713"><div>' +
    '<p begin="9.731" end="12.105"><span begin="9.731" end="9.927">The</span> <span begin="9.927" end="10.284">club</span> ' +
    '<span begin="10.284" end="10.5">lo</span><span begin="10.5" end="10.9">ver</span>' +
    '<span ttm:role="x-bg"><span begin="11" end="11.5">(ooh)</span></span></p>' +
    '<p begin="1:02.5" end="1:04">Rock &amp; roll</p>' +
    '</div></body></tt>';
  const { lines, durationSecs } = parseTtml(xml);
  assert.ok(Math.abs(durationSecs - 233.713) < 1e-9);
  assert.equal(lines[0].text, 'The club lover');
  assert.equal(lines[0].words.length, 4);
  assert.equal(lines[0].words[3].text, 'ver');
  assert.ok(Math.abs(lines[0].duration - 2.374) < 1e-9);
  assert.equal(lines[1].text, 'Rock & roll');
  assert.equal(lines[1].time, 62.5);
  assert.equal(lines[1].words, undefined);
});

test('Y03: karaoke fill follows word boundaries instead of sweeping evenly', () => {
  const { parseLrc, lineProgress } = lyricParsers();
  const [line] = parseLrc('[00:00.00]<00:00.00>aa <00:01.00>bbbbbb\n[00:10.00]next');
  // "aa bbbbbb" = 9 characters; after the first word (and its space) 3/9 are sung.
  assert.ok(Math.abs(lineProgress(line, 1.0) - (3 / 9) * 100) < 1e-6);
  // Halfway through "bbbbbb" (1 s → 10 s): 3 + 3 of 9.
  assert.ok(Math.abs(lineProgress(line, 5.5) - (6 / 9) * 100) < 1e-6);
  assert.equal(lineProgress(line, 20), 100);
  const [even] = parseLrc('[00:00.00]no words here\n[00:04.00]next');
  assert.equal(lineProgress(even, 2), 50);
});

test('Y04: online lookup prefers word-timed TTML of the right length, else LRCLIB, and asks only LRCLIB when fallbacks are off', async () => {
  const track = { id: 't', title: 'Song', artist: 'Artist', album: 'Album', duration: 200, source: 'local' };
  const lrclibLines = [{ time: 1, text: 'line', duration: 2 }];
  let fetches = 0;
  const make = ({ ttmlDur = '3:20', lyricsPlus = null } = {}) => load('services/lyrics/onlineLyrics.ts', {
    '../lrclibService': { LRCLibService: { fetchLyrics: async () => ({ trackName: 'Song', artistName: 'Artist', instrumental: false, parsedLines: lrclibLines }) } },
    './parsers': lyricParsers(),
  }, {
    Math, Number, String, RegExp, Promise, URLSearchParams, AbortSignal, Array,
    window: {},
    fetch: async (url) => {
      fetches++;
      if (url.includes('boidu')) {
        return { ok: true, status: 200, json: async () => ({ ttml: `<tt><body dur="${ttmlDur}"><p begin="1" end="2"><span begin="1" end="1.5">hi</span> <span begin="1.5" end="2">there</span></p></body></tt>` }) };
      }
      return lyricsPlus ? { ok: true, status: 200, json: async () => lyricsPlus } : { ok: false, status: 404 };
    },
  });
  const words = await make().findOnlineLyrics(track, true);
  assert.equal(words.source, 'betterlyrics');
  assert.equal(words.parsedLines[0].words.length, 2);
  // A TTML timed for a 3:50 edit is another recording: LRCLIB's lines win.
  const other = await make({ ttmlDur: '3:50' }).findOnlineLyrics(track, true);
  assert.equal(other.source, 'lrclib');
  fetches = 0;
  const off = await make().findOnlineLyrics(track, false);
  assert.equal(off.source, 'lrclib');
  assert.equal(fetches, 0);

  const { readLyricsPlus, dropKugouCredits } = make();
  const lp = readLyricsPlus({ lyrics: [{ time: 2000, duration: 1000, text: 'b', syllabus: [{ time: 2000, duration: 400, text: 'b ' }, { time: 2400, duration: 600, text: 'c' }] }, { time: 1000, text: 'a' }] }, track);
  assert.equal(lp.parsedLines.map((l) => l.text).join('|'), 'a|b c');
  assert.equal(lp.parsedLines[1].words[1].end, 3);
  const kept = dropKugouCredits([{ time: 0, text: 'Song - Artist' }, { time: 1, text: '词：Someone' }, { time: 2, text: 'Real line' }], 'Song');
  assert.equal(kept.map((l) => l.text).join('|'), 'Real line');
});

const m3u = () => load('services/m3u.ts', {}, { TextDecoder, URL, Map, Set, Math, Number, decodeURIComponent });

test('M01: M3U reads UTF-8/Latin-1, EXTINF, file URLs and relative paths, and skips streams', () => {
  const { decodeM3u, parseM3u } = m3u();
  const utf8 = new TextEncoder().encode('\uFEFF#EXTM3U\n#EXTINF:215,Sơn Tùng - Lạc Trôi\n' + String.raw`C:\Music\Lạc Trôi.flac` + '\n');
  assert.equal(parseM3u(decodeM3u(utf8)).entries[0].location, 'C:/Music/Lạc Trôi.flac');
  const latin1 = Uint8Array.from([0x43, 0x61, 0x66, 0xe9, 0x2e, 0x6d, 0x70, 0x33]); // "Café.mp3" in Latin-1
  assert.equal(decodeM3u(latin1), 'Café.mp3');
  const parsed = parseM3u([
    '#EXTM3U', '#EXTINF:200,A - B', 'file:///D:/Nh%E1%BA%A1c/a.flac',
    'http://radio.example/stream', String.raw`Album\02 song.mp3`, '', '# comment',
  ].join('\r\n'));
  assert.equal(parsed.streams, 1);
  assert.equal(parsed.entries.map((e) => e.location).join('|'), 'D:/Nhạc/a.flac|Album/02 song.mp3');
  assert.equal(parsed.entries[0].title, 'A - B');
  assert.equal(parsed.entries[0].seconds, 200);
});

test('M02: entries match library tracks by path, relative suffix, or unique file name; export round-trips', () => {
  const { parseM3u, matchM3u, exportM3u, playlistNameFromFile } = m3u();
  const tracks = [
    { id: '1', title: 'One', artist: 'X', duration: 100, path: String.raw`D:\Music\Album\01 one.flac` },
    { id: '2', title: 'Two', artist: 'X', duration: 200, path: String.raw`D:\Music\Album\02 two.flac` },
    { id: '3', title: 'Dup', artist: 'Y', duration: 50, path: String.raw`E:\A\same.mp3` },
    { id: '4', title: 'Dup', artist: 'Z', duration: 50, path: String.raw`E:\B\same.mp3` },
    { id: '5', title: 'Web', artist: 'W', duration: 10 },
  ];
  const { entries } = parseM3u(['d:/music/album/02 two.flac', String.raw`..\Album\01 one.flac`, 'same.mp3', 'gone.flac'].join('\n'));
  const { trackIds, missing } = matchM3u(entries, tracks);
  assert.equal(trackIds.join(), '2,1');
  assert.equal(missing.map((e) => e.location).join('|'), 'same.mp3|gone.flac');
  const { text, skipped } = exportM3u(tracks);
  assert.equal(skipped, 1);
  assert.ok(text.startsWith('#EXTM3U\r\n#EXTINF:100,X - One\r\n' + String.raw`D:\Music\Album\01 one.flac` + '\r\n'), text);
  assert.equal(matchM3u(parseM3u(text).entries, tracks).trackIds.join(), '1,2,3,4');
  assert.equal(playlistNameFromFile('C:/x/Road Trip.M3U8'), 'Road Trip');
});

test('S01: a play counts after 30 s of real listening, not after a skip', async () => {
  const f = playerFixture();
  const pending = f.player.playTrack(track);
  await f.opening;
  f.resolveUrl();
  await pending;
  for (let second = 1; second <= 20; second++) f.tick(second);
  assert.equal(f.stats().totalPlays, 0);
  // Seeking ahead does not count as listening.
  f.player.seek(100);
  for (let second = 101; second <= 109; second++) f.tick(second);
  assert.equal(f.stats().totalPlays, 0);
  for (let second = 110; second <= 112; second++) f.tick(second);
  assert.equal(f.stats().totalPlays, 1);
  f.player.pause();
  await f.flushStats();
});

test('S02: sleep timer "end of this track" pauses when the track ends instead of moving on', async () => {
  const f = playerFixture();
  const pending = f.player.playTrack(track);
  await f.opening;
  f.resolveUrl();
  await pending;
  f.player.toggleRepeat(); // repeat all: without the timer, the queue would start again
  f.player.sleepAtEndOfTrack();
  assert.equal(f.state().sleepAtTrackEnd, true);
  const plays = f.plays();
  f.audio.onended({ isTrusted: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(f.state().sleepAtTrackEnd, false);
  assert.equal(f.state().isPlaying, false);
  assert.equal(f.plays(), plays);
  // Cancelling clears the end-of-track mode.
  f.player.sleepAtEndOfTrack();
  f.player.cancelSleepTimer();
  assert.equal(f.state().sleepAtTrackEnd, false);
  await f.flushStats();
});

test('T01: the tonearm sweeps the record from the outer groove inward and maps back to progress', () => {
  const tt = load('utils/turntable.ts', {}, { Math });
  const dist = (p) => Math.hypot(p.x - tt.RECORD.x, p.y - tt.RECORD.y);
  // Start on the outer groove, end just outside the label, rest off the record.
  assert.ok(Math.abs(dist(tt.stylusAt(tt.armAngle(0))) - 0.92 * tt.RECORD.r) < 1e-6);
  assert.ok(Math.abs(dist(tt.stylusAt(tt.armAngle(1))) - 0.5 * tt.RECORD.r) < 1e-6);
  assert.ok(dist(tt.stylusAt(tt.REST_ANGLE)) > tt.RECORD.r);
  assert.ok(0.5 * tt.RECORD.r > tt.LABEL_RADIUS);
  assert.ok(tt.armAngle(1) > tt.armAngle(0));
  for (const f of [0, 0.25, 0.5, 0.9, 1]) assert.ok(Math.abs(tt.fractionAtAngle(tt.armAngle(f)) - f) < 1e-9);
  assert.equal(tt.fractionAtAngle(tt.REST_ANGLE), 0);
  assert.equal(tt.fractionAtAngle(tt.END_ANGLE + 20), 1);
  const p = tt.stylusAt(tt.armAngle(0.3));
  assert.ok(Math.abs(tt.angleAroundPivot(p.x, p.y) - tt.armAngle(0.3)) < 1e-9);
  assert.equal(tt.greetingFor(7), 'Chào buổi sáng');
  assert.equal(tt.greetingFor(23), 'Nghe nhạc đêm khuya');
  assert.equal(tt.greetingFor(2), 'Nghe nhạc đêm khuya');
});

test('T02: cover colours get a valid alpha for CSS washes', () => {
  const { withAlpha } = load('utils/turntable.ts', {}, { Math });
  assert.equal(withAlpha('rgb(244, 63, 94)', 0.35), 'rgba(244, 63, 94, 0.35)');
  assert.equal(withAlpha('rgba(1,2,3,1)', 0.5), 'rgba(1, 2, 3, 0.5)');
  assert.equal(withAlpha('#ff0000', 1), '#ff0000ff');
  assert.equal(withAlpha('red', 0.5), 'red');
});

test('A10: shared-mode resample notice only appears when rates differ', () => {
  const { resampleNotice } = load('utils/audioRoute.ts', {});
  assert.equal(resampleNotice(44100, 44100, 44100), null);
  assert.equal(resampleNotice(undefined, 44100, 44100), null);
  assert.equal(resampleNotice(96000, 96000, undefined), null);
  assert.match(resampleNotice(96000, 44100, 44100), /trình duyệt đổi/);
  assert.match(resampleNotice(96000, 96000, 44100), /96 kHz → 44.1 kHz/);
  assert.match(resampleNotice(undefined, 48000, 44100), /Web Audio/);
});

test('A10: sample-format carry check and mpv lookup candidates', () => {
  const { formatCarries, mpvCandidates } = require('../electron/audio-path.cjs');
  assert.equal(formatCarries('s16', 16, false), true);
  assert.equal(formatCarries('s16', 24, false), false);
  assert.equal(formatCarries('s32', 24, false), true);
  assert.equal(formatCarries('float', 24, false), true);
  assert.equal(formatCarries('floatp', 32, false), false);
  assert.equal(formatCarries('double', 32, true), true);
  assert.equal(formatCarries('weird', 16, false), null);
  const found = mpvCandidates({ PATH: ['Tools', 'Bin'].join(require('node:path').delimiter), USERPROFILE: 'Users/a', ProgramFiles: 'Program Files' });
  const normal = found.map((file) => file.replaceAll('\\', '/'));
  assert.ok(normal.includes('Tools/mpv.exe'));
  assert.ok(normal.includes('Users/a/scoop/apps/mpv/current/mpv.exe'));
  assert.ok(normal.includes('Program Files/mpv/mpv.exe'));
  assert.equal(new Set(found).size, found.length);
});

test('A11: exclusive support notice, Subsonic stream note and route stages', () => {
  const route = load('utils/audioRoute.ts', {});
  const caps = { rates: [44100, 48000], bits: [16, 24] };
  assert.equal(route.exclusiveSupportNotice(44100, 16, caps), null);
  assert.match(route.exclusiveSupportNotice(96000, 24, caps), /không nhận 96 kHz/);
  assert.match(route.exclusiveSupportNotice(44100, 32, caps), /tối đa 24-bit/);
  assert.equal(route.exclusiveSupportNotice(96000, 24, null), null);
  assert.equal(route.exclusiveSupportNotice(32000, 16, caps), null);
  assert.equal(route.subsonicStreamNote(0).transcoded, false);
  assert.match(route.subsonicStreamNote(192).text, /192 kbps/);
  assert.ok(route.EXCLUSIVE_FILE_PATTERN.test('a.FLAC') && route.EXCLUSIVE_FILE_PATTERN.test('a.aif') && !route.EXCLUSIVE_FILE_PATTERN.test('a.mp3'));

  const shared = route.buildRouteStages({ mode: 'shared', sourceLabel: 'Tệp', sourceSpec: 'FLAC', transcoded: false,
    dsp: ['EQ'], graphRate: 44100, mixRate: 48000, resampled: true, deviceName: 'Loa' });
  assert.equal(shared.map((s) => s.id).join(','), 'source,process,output,mixer,device');
  assert.equal(shared.find((s) => s.id === 'process').tone, 'warn');
  assert.equal(shared.find((s) => s.id === 'mixer').tone, 'warn');
  const exclusive = route.buildRouteStages({ mode: 'exclusive', sourceLabel: 'Tệp', sourceSpec: 'FLAC', transcoded: false,
    dsp: [], resampled: false, exclusiveRate: '96 kHz · s32', deviceName: 'DAC' });
  assert.equal(exclusive.find((s) => s.id === 'mixer').value, 'Bỏ qua');
  assert.ok(exclusive.every((s) => s.tone !== 'warn'));
  assert.equal(route.buildRouteStages({ mode: 'shared', sourceLabel: null, sourceSpec: '', transcoded: false,
    dsp: [], resampled: false })[0].id, 'process');
});

test('A11: container headers and decoder depth for the wider Exclusive format list', () => {
  const { isSupportedHeader, formatDepth, EXCLUSIVE_EXTENSIONS } = require('../electron/audio-path.cjs');
  const buf = (text, at = 0) => { const b = Buffer.alloc(12); b.write(text, at, 'ascii'); return b; };
  assert.ok(EXCLUSIVE_EXTENSIONS.includes('.ape'));
  assert.equal(isSupportedHeader(buf('fLaC'), '.flac'), true);
  assert.equal(isSupportedHeader(buf('fLaC'), '.wav'), false);
  const aiff = buf('FORM'); aiff.write('AIFF', 8, 'ascii');
  assert.equal(isSupportedHeader(aiff, '.aiff'), true);
  assert.equal(isSupportedHeader(buf('MAC '), '.ape'), true);
  assert.equal(isSupportedHeader(buf('ftyp', 4), '.m4a'), true);
  assert.equal(isSupportedHeader(buf('ID3'), '.mp3'), false);
  assert.deepEqual(formatDepth('s16p'), { bits: 16, float: false });
  assert.deepEqual(formatDepth('float'), { bits: 32, float: true });
  assert.equal(formatDepth('mystery'), null);
});


const sessionKey = 'vt_music_session';
const sessionQueueKey = 'vt_music_session_queue';

function sessionFixture(db) {
  const { useQueueStore } = load('stores/useQueueStore.ts', {});
  const seeks = [];
  const localTrack = { ...track, source: 'local' };
  const usePlayerStore = zustand.create(() => ({
    currentTime: 0, volume: 0.8, setVolume() {}, setPlaybackRate() {},
    setPreservesPitch() {}, setCrossfadeSeconds() {},
    playTrack: async (item, autoplay, position) => seeks.push([item.queueEntryId, autoplay, position]),
  }));
  let pagehide;
  const api = load('services/sessionPersistence.ts', {
    'idb-keyval': {
      ...db,
      getMany: (keys) => Promise.all(keys.map(db.get)),
      delMany: async (keys) => keys.forEach((key) => db.data.delete(key)),
    },
    '../stores/usePlayerStore': { usePlayerStore },
    '../stores/useQueueStore': { useQueueStore },
    '../stores/useLibraryStore': { useLibraryStore: { getState: () => ({ tracks: [localTrack] }) } },
    '../stores/useSubsonicStore': {},
    '../stores/useAudioOutputStore': { useAudioOutputStore: { getState: () => ({ exclusiveEnabled: false }) } },
    '../stores/usePrefsStore': load('stores/usePrefsStore.ts', {}),
  }, { window: { setTimeout, clearTimeout, addEventListener: (_, callback) => { pagehide = callback; } } });
  return { ...api, useQueueStore, usePlayerStore, seeks, localTrack, pagehide: () => pagehide() };
}

test('Session: forgetting survives automatic advance, pagehide and quit until a user selection', async () => {
  const db = storage();
  const f = sessionFixture(db);
  await f.restoreSession();
  f.useQueueStore.getState().setQueue([f.localTrack, f.localTrack], 0);
  await f.flushSession();
  await f.clearSavedSession();
  f.useQueueStore.getState().nextTrack(true);
  f.usePlayerStore.setState({ currentTime: 37 });
  f.pagehide();
  await f.flushSession();
  assert.equal(db.data.size, 0);
  const queue = f.useQueueStore.getState();
  queue.setCurrentIndex(queue.currentIndex);
  await f.flushSession();
  assert.equal(db.data.get(sessionKey).position, 37);
});

test('Session: position-only writes reuse the queue and restore the correct shuffled duplicate', async () => {
  const db = storage();
  let structuralWrites = 0;
  const setMany = db.setMany;
  db.setMany = (...args) => { structuralWrites++; return setMany(...args); };
  const f = sessionFixture(db);
  await f.restoreSession();
  f.useQueueStore.getState().setQueue([f.localTrack, f.localTrack], 1);
  const selected = f.useQueueStore.getState().currentTrack.queueEntryId;
  f.useQueueStore.getState().toggleShuffle();
  for (let i = 0; i <= 12; i++) {
    f.usePlayerStore.setState({ currentTime: i * 5 });
    await f.flushSession();
  }
  assert.equal(structuralWrites, 1);
  assert.equal(db.data.get(sessionKey).queueRevision, db.data.get(sessionQueueKey).revision);
  const restored = sessionFixture(db);
  await restored.restoreSession();
  assert.deepEqual(restored.seeks, [[selected, false, 60]]);
  await restored.clearSavedSession();
  assert.equal(db.data.size, 0);
});

test('Session: v1 restores the selected entry and position', async () => {
  const db = storage([[sessionKey, { v: 1, entries: [{ id: track.id, entryId: 'legacy' }],
    order: [0], index: 0, shuffled: false, position: 24 }]]);
  const f = sessionFixture(db);
  await f.restoreSession();
  assert.deepEqual(f.seeks, [['legacy', false, 24]]);
});

for (const lateError of [false, true]) {
  test('Subsonic: disconnect discards a late ' + (lateError ? 'failure' : 'success'), async () => {
    const db = storage([['vt_music_subsonic_config', { url: 'https://a.example', username: 'alice' }]]);
    const state = { tracks: [{ ...track, id: 'subsonic_a', source: 'subsonic' }], initLibrary: async () => {} };
    let settle;
    let requestStarted;
    let oldSignal;
    const ready = new Promise((resolve) => { requestStarted = resolve; });
    const reply = (body) => ({ ok: true, json: async () => ({ 'subsonic-response': { status: 'ok', ...body } }) });
    const { useSubsonicStore } = load('stores/useSubsonicStore.ts', {
      'idb-keyval': db, './usePrefsStore': {}, '../services/md5': { md5: () => 'token' },
      './useLibraryStore': { useLibraryStore: { getState: () => state } },
    }, {
      URLSearchParams, setTimeout, clearTimeout,
      fetch: async (raw, { signal }) => {
        const url = new URL(raw);
        const old = url.hostname === 'a.example';
        assert.equal(url.searchParams.get('u'), old ? 'alice' : 'bob');
        if (url.pathname.endsWith('ping.view')) return reply({ type: 'navidrome' });
        if (url.pathname.endsWith('getScanStatus.view')) return reply({ scanStatus: { count: 1, lastScan: url.hostname } });
        if (old && url.searchParams.get('songOffset') === '0') {
          oldSignal = signal;
          requestStarted();
          return new Promise((resolve, reject) => {
            settle = () => lateError ? reject(new Error('late failure')) :
              resolve(reply({ searchResult3: { song: [{ id: 'a' }] } }));
          });
        }
        return reply({ searchResult3: { song: url.searchParams.get('songOffset') === '0' ? [{ id: 'b' }] : [] } });
      },
    });
    state.removeTracksBySource = async () => { state.tracks = []; };
    state.mergeRemoteTracks = async (tracks, options) => {
      options.signal.throwIfAborted();
      state.tracks = tracks;
      return { added: tracks.length, updated: 0, removed: 0 };
    };
    const subsonic = useSubsonicStore.getState;
    assert.equal(await subsonic().connect('https://a.example', 'alice', 'secret'), true);
    const stale = subsonic().syncLibrary('full');
    await ready;
    await subsonic().disconnect(true);
    assert.equal(oldSignal.aborted, true);
    assert.equal(await subsonic().connect('https://b.example', 'bob', 'secret'), true);
    await subsonic().syncLibrary('full');
    settle();
    assert.equal(await stale, null);
    assert.deepEqual(Array.from(state.tracks, ({ id }) => id), [
      'subsonic_v2:' + encodeURIComponent(JSON.stringify(['https://b.example', 'bob'])) + ':b',
    ]);
    assert.equal(subsonic().config.syncInfo.lastScan, 'b.example');
    assert.equal(subsonic().syncStats.total, 1);
    assert.equal(subsonic().error, null);
  });
}

test('Quality: count all source channels before reading the encoded input', async () => {
  let reads = 0;
  const { QualityService } = load('services/qualityService.ts', {
    'idb-keyval': { ...storage(), entries: async () => [] },
    './audioStorage': { AudioStorage: { getStoredAudioSource: async () => ({
      size: 1024, arrayBuffer: async () => { reads++; },
    }) } },
    './metadataParser': { parseAudioMetadata: async () => ({
      format: { duration: 600, sampleRate: 96000, numberOfChannels: 6, lossless: true },
    }) },
    './quality/workerClient': {}, './quality/verdict': {},
    './audioAnalysisQueue': load('services/audioAnalysisQueue.ts', {}),
  });
  await assert.rejects(QualityService.check(track), /vượt giới hạn bộ nhớ/);
  assert.equal(reads, 0);
});

test('Quality: mono, stereo and 5.1 within budget reach the decoder', async () => {
  let channels = 1;
  let reads = 0;
  const analyzedChannels = [];
  const { QualityService } = load('services/qualityService.ts', {
    'idb-keyval': { ...storage(), entries: async () => [] },
    './audioStorage': { AudioStorage: { getStoredAudioSource: async () => ({
      size: 1024, arrayBuffer: async () => { reads++; return new ArrayBuffer(1024); },
    }) } },
    './metadataParser': { parseAudioMetadata: async () => ({
      format: { duration: 10, sampleRate: 48000, numberOfChannels: channels, lossless: true },
    }) },
    './quality/workerClient': { analyzeQuality: async (data) => { analyzedChannels.push(data.length); return {}; } },
    './audioAnalysisQueue': load('services/audioAnalysisQueue.ts', {}),
    './quality/verdict': { evaluate: () => [], decide: () => ({ verdict: 'genuine' }) },
  }, { OfflineAudioContext: class {
    async decodeAudioData() {
      return { numberOfChannels: channels, sampleRate: 48000, getChannelData: () => new Float32Array(1) };
    }
  } });
  for (const count of [1, 2, 6]) {
    channels = count;
    assert.equal((await QualityService.check(track)).kind, 'report');
  }
  assert.equal(reads, 3);
  assert.deepEqual(analyzedChannels, [1, 2, 2]);
});

test('Quality: batch progress avoids scanning the summary and updates one result at a time', async () => {
  const db = storage();
  const { QualityService } = load('services/qualityService.ts', {
    'idb-keyval': { ...db, entries: async () => [] },
    './audioStorage': { AudioStorage: { getStoredAudioSource: async () => ({ size: 2 }) } },
    './metadataParser': { parseAudioMetadata: async () => ({ format: { lossless: false } }) },
    './quality/workerClient': {}, './quality/verdict': {},
    './audioAnalysisQueue': load('services/audioAnalysisQueue.ts', {}),
  });
  await QualityService.init();
  const tracks = Array.from({ length: 10_000 }, (_, i) => ({ ...track, id: String(i), source: 'local' }));
  const summary = QualityService.trackSummary(tracks);
  let notifications = 0;
  const unsubscribe = summary.subscribe(() => { notifications++; });
  const lookup = QualityService.lookup.bind(QualityService);
  let lookups = 0;
  QualityService.lookup = (item) => { lookups++; return lookup(item); };
  await QualityService.runBatch(tracks.slice(0, 2));
  assert.equal(lookups, 4); // two to build the batch, two to update the summary
  assert.equal(notifications, 2);
  assert.equal(summary.getSnapshot().lossy, 2);
  unsubscribe();
});


test('Duplicate cleaner: confirms against the latest library even before a re-render', async () => {
  const tracks = [
    { ...track, id: 'a1' }, { ...track, id: 'a2' },
    { ...track, id: 'b1', title: 'B' }, { ...track, id: 'b2', title: 'B' },
  ];
  let removed;
  const state = { tracks, removeTracks: async (ids) => { removed = ids; } };
  const library = Object.assign((select) => select(state), { getState: () => state });
  const jsx = (type, props) => ({ type, props });
  const { DuplicateCleanerModal } = load('components/modals/DuplicateCleanerModal.tsx', {
    'react': { useMemo: (compute) => compute(), useEffect() {},
      useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}] },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'lucide-react': noops,
    '../../stores/useLibraryStore': { useLibraryStore: library },
    '../../utils/format': { formatFileSize: () => '', formatSampleRate: () => '',
      getAudioQualityInfo: () => ({}) },
  }, { setTimeout() {} });
  function findDeleteButton(node) {
    if (Array.isArray(node)) return node.map(findDeleteButton).find(Boolean);
    if (node?.type === 'button' && typeof node.props.disabled === 'boolean') return node;
    return node?.props && findDeleteButton(node.props.children);
  }
  const modal = DuplicateCleanerModal({ isOpen: true, onClose() {} });
  state.tracks = tracks.map((item) => item.id === 'a2' ? { ...item, title: 'Live' } : item);
  await findDeleteButton(modal).props.onClick();
  assert.deepEqual(Array.from(removed), ['b2']);
});

// ---- Kế hoạch 24/11/2026 (KE-HOACH-LOI-HIEU-NANG-2026-11-24.md) ----

function statsFixture(db) {
  const writes = [];
  const spy = {
    ...db,
    setMany: async (entries) => {
      writes.push(entries.map(([key]) => key));
      return db.setMany(entries);
    },
  };
  const loaded = load('stores/useStatsStore.ts', {
    'idb-keyval': spy, '../services/coverStore': {},
    '../services/statsAnalytics': load('services/statsAnalytics.ts', {}),
  });
  return { ...loaded, stats: loaded.useStatsStore.getState, writes };
}

const statEvent = (i) => ({ t: 1_700_000_000_000 + i, id: `t${i % 50}`, title: `T${i}`, artist: 'A', sec: 60 });

test('K24-P01: listening time waits and then writes only the summary and the last history chunk', async () => {
  const db = storage();
  const f = statsFixture(db);
  await f.stats().initStats();
  const history = Array.from({ length: 2500 }, (_, i) => statEvent(i));
  await f.stats().importStats({ totalPlays: 2500, totalSeconds: 150000, trackMap: {}, artistMap: { A: 2500 }, history }, 'replace');
  f.writes.length = 0;

  await f.stats().recordTrackPlay(track, 30);
  assert.equal(f.writes.length, 1);
  assert.deepEqual([...f.writes[0]].sort(), ['vt_music_stats_history_2', 'vt_music_stats_summary', 'vt_music_stats_tracks']);

  // A minute of listening: no write yet (it waits for the next play, quit, or 30 s).
  for (let i = 0; i < 12; i++) f.stats().addListenTime(5, track.id);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(f.writes.length, 1);
  await f.flushStats();
  assert.equal(f.writes.length, 2);
  assert.deepEqual([...f.writes[1]].sort(), ['vt_music_stats_history_2', 'vt_music_stats_summary']);

  // A fresh start reads the same stats back.
  const again = statsFixture(db);
  await again.stats().initStats();
  assert.equal(again.stats().history.length, 2501);
  assert.equal(again.stats().history[2500].sec, 90);
  assert.equal(again.stats().totalSeconds, 150000 + 90);
  assert.equal(again.stats().trackMap.a.count, 1);
  assert.equal(again.writes.length, 0);
});

test('K24-P01: trimming the oldest play rewrites two chunks, and the legacy key is migrated', async () => {
  const { HISTORY_LIMIT } = load('services/statsAnalytics.ts', {});
  const history = Array.from({ length: HISTORY_LIMIT }, (_, i) => statEvent(i));
  const db = storage([['vt_music_listening_stats', { totalPlays: HISTORY_LIMIT, totalSeconds: 1, trackMap: {}, artistMap: {}, history }]]);
  const f = statsFixture(db);
  await f.stats().initStats();
  assert.equal(db.data.has('vt_music_listening_stats'), false);
  assert.equal(db.data.get('vt_music_stats_summary').historyLength, HISTORY_LIMIT);
  f.writes.length = 0;

  await f.stats().recordTrackPlay(track, 30);
  assert.equal(f.stats().history.length, HISTORY_LIMIT);
  assert.deepEqual([...f.writes[0]].sort(), [
    'vt_music_stats_history_0', 'vt_music_stats_history_30', 'vt_music_stats_summary', 'vt_music_stats_tracks',
  ]);
  const again = statsFixture(db);
  await again.stats().initStats();
  assert.equal(again.stats().history.length, HISTORY_LIMIT);
  assert.equal(again.stats().history[0].title, 'T1');
  assert.equal(again.stats().history.at(-1).id, 'a');

  await again.stats().clearStats();
  const empty = statsFixture(db);
  await empty.stats().initStats();
  assert.equal(empty.stats().history.length, 0);
  assert.equal([...db.data.keys()].filter((key) => key.startsWith('vt_music_stats_history_')).length, 0);
});

function meterClient(createMeterWorker) {
  return load('services/loudness/meterClient.ts', {
    './ebur128': ebu(), './createMeterWorker': { createMeterWorker },
  }, { setTimeout, clearTimeout, Set });
}

function loudnessFixture(readAudioLoudness, meter, sharedQueue = load('services/audioAnalysisQueue.ts', {})) {
  const reads = [];
  const rates = [];
  class OfflineAudioContext {
    constructor(_channels, _length, rate) { rates.push(rate); }
    async decodeAudioData() {
      const data = new Float32Array(48000).map((_, i) => 0.1 * Math.sin(i / 10));
      return { sampleRate: 48000, numberOfChannels: 1, length: data.length, getChannelData: () => data };
    }
  }
  const { LoudnessService, loudnessDecodeRate, MAX_DECODE_PCM_BYTES, ...rest } = load('services/loudnessService.ts', {
    './audioAnalysisQueue': sharedQueue,
    'idb-keyval': { ...storage(), entries: async () => [] },
    './audioStorage': { AudioStorage: {
      getStoredAudioSource: async () => undefined,
      readDiskAudio: async (path, max) => { reads.push([path, max]); return new Blob([new Uint8Array(1000)]); },
    } },
    './metadataParser': { parseAudioMetadata: async () => ({ common: {} }) },
    './loudness/ebur128': ebu(),
    './loudness/meterClient': meter ?? meterClient(() => { throw new Error('no workers here'); }),
  }, {
    OfflineAudioContext, setTimeout,
    window: { setTimeout, clearTimeout, addEventListener() {}, electronAPI: { readAudioLoudness } },
  });
  return { LoudnessService, loudnessDecodeRate, MAX_DECODE_PCM_BYTES, reads, rates, rest };
}

test('K24-B01: the loudness decode rate keeps PCM within budget and skips files that cannot fit', () => {
  const { loudnessDecodeRate, MAX_DECODE_PCM_BYTES } = loudnessFixture(async () => null);
  assert.equal(loudnessDecodeRate(5 * 60, 2, 50e6), 48000);
  assert.equal(loudnessDecodeRate(15 * 60, 2, 150e6), 24000);
  assert.equal(loudnessDecodeRate(30 * 60, 2, 150e6), 16000);
  assert.equal(loudnessDecodeRate(45 * 60, 2, 150e6), null);
  assert.equal(loudnessDecodeRate(10 * 60, 6, 150e6), 16000);
  // Unknown length: estimated from the size at 128 kbps.
  assert.equal(loudnessDecodeRate(0, 2, 150e6), null);
  for (const minutes of [1, 8, 11, 20, 30]) {
    const rate = loudnessDecodeRate(minutes * 60, 2, 0);
    assert.ok(minutes * 60 * rate * 2 * 4 <= MAX_DECODE_PCM_BYTES, `${minutes} min`);
  }
});

test('K24-B01: a 45-minute untagged track is not read or decoded; a short one decodes at 48 kHz', async () => {
  const f = loudnessFixture(async () => ({ size: 150e6, tags: null, parsed: true }));
  const long = { id: 'long', source: 'local', path: 'D:/m/long.flac', duration: 45 * 60, channels: 2 };
  const entry = await f.LoudnessService.request(long, true);
  assert.equal(entry.source, 'failed');
  assert.equal(f.reads.length, 0);
  assert.equal(f.rates.length, 0);

  const short = { id: 'short', source: 'local', path: 'D:/m/short.flac', duration: 4 * 60, channels: 2 };
  const measured = await f.LoudnessService.request(short, true);
  assert.equal(measured.source, 'measured');
  assert.equal(f.reads.length, 1);
  assert.deepEqual(f.rates, [48000]);
});

function fakeAudioGraph() {
  const edges = new Set();
  let nodeCount = 0;
  const ctx = { currentTime: 0, sampleRate: 48000, state: 'running', resume: async () => {}, suspend: async () => {} };
  const param = (value) => ({
    value,
    cancelScheduledValues() {},
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    setTargetAtTime(v) { this.value = v; },
    setValueCurveAtTime() {},
  });
  const node = (kind, extra = {}) => {
    const self = {
      kind, id: ++nodeCount, gain: param(1), frequency: param(0), Q: param(1),
      threshold: param(0), knee: param(0), ratio: param(1), attack: param(0), release: param(0),
      connect(target) { edges.add(`${self.id}>${target.id}`); return target; },
      disconnect(target) {
        if (target) edges.delete(`${self.id}>${target.id}`);
        else for (const e of [...edges]) if (e.startsWith(`${self.id}>`)) edges.delete(e);
      },
      ...extra,
    };
    return self;
  };
  const nodes = [];
  const make = (type, extra) => { const n = node(type, extra); nodes.push(n); return n; };
  Object.assign(ctx, {
    destination: make('destination'),
    createGain: () => make('gain'),
    createAnalyser: () => make('analyser', { frequencyBinCount: 64, getByteFrequencyData() {} }),
    createBiquadFilter: () => make('biquad'),
    createWaveShaper: () => make('shaper'),
    createChannelSplitter: () => make('splitter'),
    createChannelMerger: () => make('merger'),
    createDynamicsCompressor: () => make('compressor'),
    createMediaElementSource: () => make('source'),
    createIIRFilter: () => make('iir'),
  });
  const inbound = (type) => nodes.filter((n) => n.kind === type)
    .reduce((sum, n) => sum + [...edges].filter((e) => e.endsWith(`>${n.id}`)).length, 0);
  // Every node fed (directly or not) by the media sources.
  const live = () => {
    const seen = new Set(nodes.filter((n) => n.kind === 'source').map((n) => n.id));
    let grew = true;
    while (grew) {
      grew = false;
      for (const e of edges) {
        const [from, to] = e.split('>').map(Number);
        if (seen.has(from) && !seen.has(to)) { seen.add(to); grew = true; }
      }
    }
    return (type) => nodes.filter((n) => n.kind === type && seen.has(n.id)).length;
  };
  class AudioContext { constructor() { return ctx; } }
  class Audio { constructor() { this.paused = true; } play() { this.paused = false; return Promise.resolve(); } pause() {} }
  return { AudioContext, Audio, inbound, live, ctx };
}

function loadEngine(graph) {
  return load('services/audioEngine.ts', {
    '../stores/useAudioOutputStore': { useAudioOutputStore: { setState() {}, getState: () => ({}) } },
    '../utils/crossfade': load('utils/crossfade.ts', {}),
    '../utils/audioRoute': { EXCLUSIVE_FILE_PATTERN: /\.flac$/i },
    './peq/biquad': { bandCoefficients: () => ({ b: [1, 0, 0], a: [1, 0, 0] }) },
    './dspBranch': load('services/dspBranch.ts', {}, { setTimeout, clearTimeout }),
  }, {
    Audio: graph.Audio, setTimeout, clearTimeout, HTMLMediaElement: class {},
    window: { setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() {}, AudioContext: graph.AudioContext },
  }).audioEngine;
}

test('K24-P03: effects that are off or flat are taken out of the audio graph', async () => {
  const graph = fakeAudioGraph();
  const engine = loadEngine(graph);
  engine.initAudioContext();
  let live = graph.live();
  // Defaults: EQ flat, tube and spatial off, limiter on.
  assert.equal(live('biquad'), 0);
  assert.equal(live('shaper'), 0);
  assert.equal(live('splitter'), 0);
  assert.equal(live('compressor'), 1);
  assert.equal(live('destination'), 1);

  engine.setEqualizerBand(3, 4);
  engine.setTubeWarmth(true, 35);
  engine.setSpatialAudio(true, 50);
  live = graph.live();
  assert.equal(live('biquad'), 10);
  assert.equal(live('shaper'), 1);
  assert.equal(live('splitter'), 1);

  // Switching off fades out first, then disconnects.
  engine.setEqualizerEnabled(false);
  engine.setTubeWarmth(false, 35);
  engine.setSpatialAudio(false, 50);
  engine.setLoudnessNormalization(false);
  assert.equal(graph.live()('shaper'), 1);
  await new Promise((resolve) => setTimeout(resolve, 150));
  live = graph.live();
  assert.equal(live('biquad'), 0);
  assert.equal(live('shaper'), 0);
  assert.equal(live('splitter'), 0);
  assert.equal(live('compressor'), 0);
  assert.equal(live('destination'), 1);

  // Back on before the fade-out ends: stays connected.
  engine.setTubeWarmth(true, 35);
  engine.setTubeWarmth(false, 35);
  engine.setTubeWarmth(true, 35);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(graph.live()('shaper'), 1);
  assert.equal(graph.inbound('shaper'), 1);
});

test('K24-P04: Now Playing and the mini player re-render with the position only in their small progress parts', () => {
  const base = { currentTime: 10, duration: 200, isPlaying: true, dominantColor: 'rgb(1,2,3)', repeatMode: 'off', volume: 0.5, isMuted: false };
  const later = { ...base, currentTime: 10.25 };
  const selectors = [];
  const fn = () => {};
  const player = Object.assign((select) => { selectors.push(select); return select(base); }, {
    getState: () => ({ ...base, togglePlay: fn, playNext: fn, playPrevious: fn, seek: fn, toggleRepeat: fn }),
  });
  const plain = (state) => Object.assign((select) => select(state), { getState: () => state });
  const jsx = (type, props) => ({ type, props });
  const react = {
    memo: (component) => component, useEffect() {}, useId: () => ':r1:', useMemo: (compute) => compute(),
    useRef: (value) => ({ current: value }), useState: (initial) => [typeof initial === 'function' ? initial() : initial, fn],
  };
  const common = {
    'react': react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' }, 'lucide-react': noops,
    '../../stores/usePlayerStore': { usePlayerStore: player },
    '../../stores/useQueueStore': { useQueueStore: plain({ currentTrack: track, isShuffled: false, toggleShuffle: fn }) },
    '../../utils/trackMedia': { useTrackCoverUrl: () => '' },
    '../../utils/accent': load('utils/accent.ts', {}),
    '../ui/CinematicBackdrop': {},
  };
  const { NowPlayingView } = load('components/views/NowPlayingView.tsx', {
    ...common,
    '../../stores/useLyricsStore': { useLyricsStore: plain({}) },
    '../../stores/useLibraryStore': { useLibraryStore: plain({ openAlbum: fn, openArtist: fn }) },
    '../../stores/useNowPlayingStore': { useNowPlayingStore: plain({ close: fn, tab: 'lyrics', setTab: fn, coverStyle: 'vinyl', toggleCoverStyle: fn }) },
    '../../utils/format': new Proxy({ getAudioQualityInfo: () => ({}) }, { get: (t, k) => t[k] ?? (() => '') }),
    '../../services/lyrics/parsers': {}, '../ui/KaraokeText': {}, '../ui/TrackCover': {}, '../ui/WaveProgress': {},
    '../../services/audioEngine': {}, '../../utils/trackText': { trackDisplayTitle: () => 'A', trackDisplayArtist: () => 'B' },
    '../../utils/turntable': load('utils/turntable.ts', {}, { Math }),
    '../../utils/scrollIntoContainer': { scrollIntoContainer: fn },
  }, { window: { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) } });
  const { MiniPlayerView } = load('components/views/MiniPlayerView.tsx', {
    ...common,
    '../../stores/useAudioOutputStore': { useAudioOutputStore: plain({ status: { mode: 'shared' } }) },
    '../../stores/useFloatingLyricStore': { useFloatingLyricStore: plain({ isOpen: false, toggleExternalWindow: fn }) },
    '../../utils/format': { formatTime: () => '0:00', getAudioQualityInfo: () => ({}) },
  }, { window: {} });

  for (const [name, View] of [['NowPlayingView', NowPlayingView], ['MiniPlayerView', MiniPlayerView]]) {
    selectors.length = 0;
    View({});
    assert.ok(selectors.length > 0, name);
    for (const select of selectors) {
      assert.ok(Object.is(select(base), select(later)), `${name} subscribes to the playback position: ${select}`);
    }
  }
});

test('K24-P02: loudness is metered in a worker with the samples transferred, and a lost worker means "retry later"', async () => {
  const { LoudnessMeter } = ebu();
  const tone = () => new Float32Array(96000).map((_, i) => 0.2 * Math.sin(i / 7));
  const expected = (() => { const m = new LoudnessMeter(48000, 2); m.process([tone(), tone()]); return m.result(); })();

  let transferred;
  let created = 0;
  const healthy = meterClient(() => {
    created++;
    const worker = {
      postMessage(message, transfer) {
        transferred = transfer;
        setTimeout(() => {
          const meter = new LoudnessMeter(message.sampleRate, message.channels.length);
          meter.process(message.channels);
          worker.onmessage({ data: { id: message.id, result: meter.result() } });
        }, 0);
      },
      terminate() {},
    };
    return worker;
  });
  const channels = [tone(), tone()];
  const result = await healthy.measureLoudness(48000, channels);
  assert.ok(Math.abs(result.integratedLufs - expected.integratedLufs) < 1e-9);
  assert.equal(transferred.length, 2);
  assert.ok(transferred.includes(channels[0].buffer) && transferred.includes(channels[1].buffer));
  await healthy.measureLoudness(48000, [tone()]);
  assert.equal(created, 1, 'one worker is reused');

  // No worker at all: measured on this thread.
  const none = meterClient(() => { throw new Error('unsupported'); });
  const here = await none.measureLoudness(48000, [tone(), tone()]);
  assert.ok(Math.abs(here.integratedLufs - expected.integratedLufs) < 1e-9);

  // The worker crashes after taking the samples: nothing is cached, so the sweep retries later.
  const crashing = meterClient(() => {
    const worker = {
      postMessage() { setTimeout(() => worker.onerror({ message: 'boom', preventDefault() {} }), 0); },
      terminate() {},
    };
    return worker;
  });
  await assert.rejects(crashing.measureLoudness(48000, [tone()]), crashing.MeterWorkerLost);
  const f = loudnessFixture(async () => ({ size: 1000, tags: null, parsed: true }), crashing);
  const song = { id: 's', source: 'local', path: 'D:/m/s.flac', duration: 60, channels: 2 };
  assert.equal(await f.LoudnessService.request(song, true), null);
  assert.equal(f.LoudnessService.lookup(song), null);
});

test('K24-B02: album gain waits until every track of the album has a result', async () => {
  const f = loudnessFixture(async () => ({ size: 1000, tags: null, parsed: true }));
  const albumTrack = (id) => ({ id, source: 'local', path: `D:/m/${id}.flac`, duration: 60, channels: 2, album: 'Album X', artist: 'Ca sĩ' });
  const [a1, a2, a3] = ['a1', 'a2', 'a3'].map(albumTrack);
  const other = { ...albumTrack('o1'), album: 'Khác' };
  const radio = { ...albumTrack('r1'), source: 'radio' };
  const library = [a1, a2, a3, other, radio];
  await f.LoudnessService.request(a1, true);
  await f.LoudnessService.request(a2, true);
  assert.equal(f.LoudnessService.gainFor(a1, 'album', -14, library).source, 'measured');

  // Playing in album mode queues the rest of the album.
  f.LoudnessService.requestAlbum(a1, library);
  await f.LoudnessService.request(a3);
  assert.equal(f.reads.length, 3);
  const gain = f.LoudnessService.gainFor(a1, 'album', -14, library);
  assert.equal(gain.source, 'album-measured');
  assert.equal(f.LoudnessService.gainFor(a3, 'album', -14, library).gainDb, gain.gainDb);
  // The radio entry with the same album name never blocks it (it cannot be measured), the other
  // album stays unmeasured, and track mode still uses each track's own loudness.
  assert.equal(f.LoudnessService.lookup(other), null);
  assert.equal(f.LoudnessService.gainFor(a2, 'track', -14, library).source, 'measured');
});

test('K24-P07: the music folder walk reads folders in parallel and returns every file in path order', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { walkMusicFolder } = require('../electron/library-file-scan.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-walk-'));
  try {
    const expected = [];
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b < 3; b++) {
        const dir = path.join(root, `Artist ${a}`, `Album ${b}`);
        fs.mkdirSync(dir, { recursive: true });
        for (const name of ['01.flac', '02.mp3', 'cover.jpg', '01.lrc']) {
          fs.writeFileSync(path.join(dir, name), 'x');
          if (!name.endsWith('.jpg')) expected.push(path.join(dir, name));
        }
      }
    }
    fs.writeFileSync(path.join(root, 'single.wav'), 'x');
    expected.push(path.join(root, 'single.wav'));
    expected.sort();
    const { files, errors } = await walkMusicFolder(root, { concurrency: 3 });
    assert.deepEqual(errors, []);
    assert.deepEqual(files.map((file) => file.path), expected);
    assert.ok(files.find((file) => file.path.endsWith('01.lrc')).isLyric);

    const missing = await walkMusicFolder(path.join(root, 'nope'));
    assert.deepEqual(missing.files, []);
    assert.equal(missing.errors.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('K24-S01: the Web Remote event stream takes a one-time ticket, not the device token', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createWebRemote } = require('../electron/web-remote.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-remote-'));
  const remote = createWebRemote({
    userDataDir: dir, htmlPath: path.join(dir, 'none.html'), getLocalIp: () => '127.0.0.1',
    getState: () => ({ title: 'T', isPlaying: false }), sendToApp() {},
  });
  try {
    const state = await remote.setEnabled(true);
    const base = `http://127.0.0.1:${state.port}`;
    const paired = await (await fetch(`${base}/api/pair`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: state.pairingCode }),
    })).json();
    assert.ok(paired.token);

    const events = async (query) => {
      const controller = new AbortController();
      const response = await fetch(`${base}/events?${query}`, { signal: controller.signal });
      const status = response.status;
      controller.abort();
      await response.body?.cancel().catch(() => {});
      return status;
    };
    assert.equal(await events(`token=${paired.token}`), 401);
    const ticketFor = async (token) => fetch(`${base}/api/events-ticket`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    assert.equal((await ticketFor('wrong')).status, 401);
    const { ticket } = await (await ticketFor(paired.token)).json();
    assert.match(ticket, /^[0-9a-f]{48}$/);
    assert.equal(await events(`ticket=${ticket}`), 200);
    assert.equal(await events(`ticket=${ticket}`), 401, 'a ticket works once');

    // Revoking the device also voids tickets it has not used yet.
    const { ticket: unused } = await (await ticketFor(paired.token)).json();
    remote.revokeDevice('all');
    assert.equal(await events(`ticket=${unused}`), 401);
  } finally {
    remote.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('K24-B04: a track shorter than 20 s can count as a play', async () => {
  const f = statsFixture(storage());
  await f.stats().initStats();
  await f.stats().recordTrackPlay({ ...track, id: 'short', duration: 12 }, 6);
  assert.equal(f.stats().totalPlays, 1);
  await f.stats().recordTrackPlay({ ...track, id: 'skip', duration: 180 }, 6);
  assert.equal(f.stats().totalPlays, 1, 'a 6 s skip of a long track still does not count');
  await f.flushStats();
});

test('K24-P06: device polling is fast only while the output list is shown, slow for Exclusive', () => {
  const intervals = new Map();
  let nextTimer = 1;
  const doc = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
  const win = {
    setInterval: (fn, ms) => { const id = nextTimer++; intervals.set(id, ms); return id; },
    clearInterval: (id) => intervals.delete(id),
    setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {},
    electronAPI: { readWindowsAudioOutputs: async () => null },
  };
  let effect;
  const mod = load('stores/useAudioOutputStore.ts', { 'react': { useEffect: (fn) => { effect = fn; } } }, {
    window: win, document: doc, navigator: {}, clearInterval: win.clearInterval, clearTimeout, setTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  const stop = mod.monitorAudioOutputs();
  const active = () => [...intervals.values()];
  assert.deepEqual(active(), []);
  mod.useAudioOutputStore.setState({ exclusiveEnabled: true });
  assert.deepEqual(active(), [mod.BACKGROUND_POLL_MS]);
  mod.useLiveAudioOutputs();
  const unmount = effect();
  assert.deepEqual(active(), [mod.LIVE_POLL_MS]);
  unmount();
  assert.deepEqual(active(), [mod.BACKGROUND_POLL_MS]);
  stop();
  assert.deepEqual(active(), []);
});

test('K25-M01: mpv is installed with WinGet and then found in its package folder', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const Module = require('node:module');
  const { EventEmitter } = require('node:events');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-mpv-'));
  const env = { ...process.env };
  for (const key of ['PATH', 'Path', 'SCOOP', 'ChocolateyInstall', 'ProgramFiles', 'ProgramFiles(x86)']) delete process.env[key];
  process.env.USERPROFILE = path.join(root, 'home');
  process.env.LOCALAPPDATA = path.join(root, 'local');
  const calls = [];
  let wingetPresent = true;
  const spawn = (command, args) => {
    calls.push({ command, args });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      if (!wingetPresent) return child.emit('error', Object.assign(new Error('no winget'), { code: 'ENOENT' }));
      const dir = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages', 'mpv-player.mpv-CI.MSVC_Microsoft.Winget.Source_8wekyb3d8bbwe');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'mpv.exe'), 'MZ');
      child.emit('close', 0);
    });
    return child;
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return { app: { getPath: () => path.join(root, 'userData') } };
    if (request === './windows-audio.cjs') return { readWindowsAudio: async () => null, onWindowsAudioChange: () => () => {} };
    if (request === 'node:child_process') return { spawn };
    return originalLoad.call(this, request, parent, isMain);
  };
  const modulePath = require.resolve('../electron/exclusive-audio.cjs');
  try {
    fs.mkdirSync(path.join(root, 'userData'), { recursive: true });
    delete require.cache[modulePath];
    const audio = require(modulePath);

    wingetPresent = false;
    const missing = await audio.installMpv();
    assert.equal(missing.ok, false);
    assert.match(missing.error, /WinGet/);
    assert.equal(await audio.configuredMpv(), null);

    wingetPresent = true;
    const [first, second] = await Promise.all([audio.installMpv(), audio.installMpv()]);
    assert.equal(calls.length, 2, 'concurrent installs share one WinGet run');
    assert.equal(first, second);
    assert.equal(first.ok, true);
    assert.match(first.path, /mpv-player\.mpv-CI\.MSVC_.*mpv\.exe$/);
    assert.ok(calls[1].args.includes('mpv-player.mpv-CI.MSVC'));
    assert.ok(calls[1].args.includes('--silent'));
    assert.equal(await audio.configuredMpv(), first.path);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'userData', 'mpv-executable.json'), 'utf8')), first.path);

    // Already installed: no second WinGet run.
    assert.equal((await audio.installMpv()).path, first.path);
    assert.equal(calls.length, 2);
  } finally {
    Module._load = originalLoad;
    delete require.cache[modulePath];
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('U01: the accent palette keeps the cover hue, lifts muddy and dark colours, and leaves greys grey', () => {
  const { accentPalette, parseColor, rgbToHsl } = load('utils/accent.ts', {});
  const hue = (css) => Math.round(rgbToHsl(parseColor(css))[0]);
  const lightness = (css) => rgbToHsl(parseColor(css))[2];
  const sat = (css) => rgbToHsl(parseColor(css))[1];

  const blue = accentPalette('rgb(40, 60, 110)');          // dark, muted blue
  assert.ok(Math.abs(hue(blue.base) - hue('rgb(40, 60, 110)')) <= 2);
  assert.ok(lightness(blue.base) >= 0.49 && sat(blue.base) >= 0.49);
  assert.ok(lightness(blue.light) > lightness(blue.base));
  assert.notEqual(hue(blue.shift), hue(blue.base));

  const grey = accentPalette('rgb(120, 120, 120)');
  assert.ok(sat(grey.base) < 0.1 && sat(grey.shift) < 0.1);

  assert.equal(JSON.stringify(parseColor('#ff0000')), '[255,0,0]');
  assert.equal(accentPalette('not a colour').base, accentPalette('rgb(244, 63, 94)').base);
});

test('U02: the background-effects preference defaults to full and ignores a stored value that is not a level', () => {
  const store = (stored) => {
    const ls = { getItem: () => stored, setItem() {} };
    return load('stores/usePrefsStore.ts', { zustand: { create: (init) => init(() => {}, () => ({})) } }, { localStorage: ls });
  };
  assert.equal(store(null).readPrefs().effects, 'full');
  assert.equal(store(JSON.stringify({ effects: 'light' })).readPrefs().effects, 'light');
  assert.equal(store(JSON.stringify({ effects: 'off' })).readPrefs().effects, 'off');
  assert.equal(store(JSON.stringify({ effects: 'ultra' })).readPrefs().effects, 'full');
  assert.equal(store('not json').readPrefs().effects, 'full');
});

test('D10-R01: a malformed request URL gets 400 and the Web Remote keeps serving', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const net = require('node:net');
  const path = require('node:path');
  const { createWebRemote } = require('../electron/web-remote.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-remote-'));
  const remote = createWebRemote({
    userDataDir: dir, htmlPath: path.join(__dirname, '..', 'electron', 'remote-page.html'), getLocalIp: () => '127.0.0.1',
    getState: () => ({}), sendToApp() {},
  });
  try {
    const { port } = await remote.setEnabled(true);
    const reply = await new Promise((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1', () => socket.write('GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
      socket.setTimeout(2000, () => { socket.destroy(); reject(new Error('no reply')); });
      socket.once('data', (data) => { socket.destroy(); resolve(String(data)); });
      socket.once('error', reject);
    });
    assert.match(reply, /^HTTP\/1\.1 400/);
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
  } finally {
    remote.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('D10-R02: one broken track is reported once, and a later failure is reported again', async () => {
  const f = playerFixture();
  const tracks = [1, 2, 3, 4].map((n) => ({ ...track, id: 't' + n, source: 'subsonic' }));
  Object.assign(f.queue, { queue: tracks, currentTrack: tracks[0] });
  // A browser both fires `error` on the element and rejects play() for the same bad source.
  f.engine.play = async () => {
    f.audio.error = { code: 4 };
    f.audio.onerror({});
    throw new Error('NotSupportedError');
  };
  const playing = f.player.playTrack(tracks[0]);
  await f.opening;
  f.resolveUrl();
  await playing;
  assert.equal(f.toasts.length, 1);

  // The same track recovers, then drops out: that is a new failure.
  f.audio.error = null;
  f.audio.paused = false;
  f.audio.onplaying();
  f.audio.error = { code: 2 };
  f.audio.onerror({});
  assert.equal(f.toasts.length, 2);
  f.player.pause();
});

test('D10-R03: single-key shortcuts ignore Ctrl, Alt and Meta chords, except Ctrl+Left/Right', () => {
  const { isForeignChord } = load('utils/shortcuts.ts', {});
  const key = (code, modifiers = {}) => ({ code, ctrlKey: false, altKey: false, metaKey: false, ...modifiers });
  for (const code of ['KeyV', 'KeyS', 'KeyL', 'Digit1', 'ArrowUp', 'Space']) {
    assert.equal(isForeignChord(key(code, { ctrlKey: true })), true, 'Ctrl+' + code);
    assert.equal(isForeignChord(key(code, { metaKey: true })), true, 'Meta+' + code);
    assert.equal(isForeignChord(key(code, { altKey: true })), true, 'Alt+' + code);
    assert.equal(isForeignChord(key(code)), false, code);
  }
  assert.equal(isForeignChord(key('ArrowLeft', { ctrlKey: true })), false);
  assert.equal(isForeignChord(key('ArrowRight', { ctrlKey: true })), false);
  assert.equal(isForeignChord(key('ArrowLeft', { altKey: true })), true);
  assert.equal(isForeignChord(key('ArrowRight', { ctrlKey: true, altKey: true })), true);
});

test('D10-R04: removing the unknown artist removes every track shown in that group', async () => {
  const groups = load('utils/libraryGroups.ts', { './trackMedia': { hasTrackCover: () => false } });
  const tracks = [
    { ...track, id: 'empty', artist: '' },
    { ...track, id: 'blank', artist: '  ' },
    { ...track, id: 'named', artist: groups.UNKNOWN_ARTIST },
    { ...track, id: 'other', artist: 'Khác' },
  ];
  const { useLibraryStore } = load('stores/useLibraryStore.ts', {
    '../services/backup': { applyBackup() {} }, '../services/smartRules': { isCustomSmartId: () => false },
    '../services/libraryRecords': {}, '../services/metadataService': {}, '../services/audioStorage': {},
    './useQueueStore': { useQueueStore: { getState: () => ({ currentTrack: null, queue: [], removeTracksById: () => ({ wasCurrent: false }) }) } },
    './usePlayerStore': { usePlayerStore: { getState: () => ({ isPlaying: false }) } },
    './usePodcastStore': {}, './useStatsStore': {},
    './usePrefsStore': load('stores/usePrefsStore.ts', {}),
    '../services/coverStore': {}, '../utils/libraryGroups': groups,
  }, { console: { warn() {} } });
  useLibraryStore.setState({ tracks, playlists: [] });
  const group = groups.groupArtists(tracks).find((item) => item.artist === groups.UNKNOWN_ARTIST);
  assert.equal(group.tracks.length, 3);
  // The same argument ArtistsView passes. Saving fails here (no storage), which is not under test.
  await useLibraryStore.getState().removeArtist(group.tracks[0].artist).catch(() => {});
  assert.deepEqual(Array.from(useLibraryStore.getState().tracks, ({ id }) => id), ['other']);
});

test('D10-R05: the browser guide is the same document as the one shipped with the app', () => {
  const read = (...parts) => readFileSync(join(__dirname, '..', ...parts), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(read('public', 'guide.html') === read('guide.html'), 'copy guide.html to public/guide.html');
});


test('V01 update check compares version numbers, not strings', () => {
  const { isNewerVersion } = load('services/updateCheck.ts', {});
  assert.equal(isNewerVersion('1.3.10', '1.3.2'), true);
  assert.equal(isNewerVersion('v1.4', '1.3.2'), true);
  assert.equal(isNewerVersion('1.3.2', '1.3.2'), false);
  assert.equal(isNewerVersion('1.3.2.0', '1.3.2'), false);
  assert.equal(isNewerVersion('1.2.32612', '1.3.2'), false);
  assert.equal(isNewerVersion('', '1.3.2'), false);
  assert.equal(isNewerVersion('bản mới', '1.3.2'), false);
});

test('V02 update check returns the store version only when it is newer', async () => {
  const { checkForUpdate } = load('services/updateCheck.ts', {});
  let requested = '';
  const reply = (latest) => async (url) => {
    requested = url;
    return { ok: true, json: async () => ({ success: true, all_checked: [{ id: 31, latest_version_name: latest }] }) };
  };
  const found = await checkForUpdate('1.3.2', reply('1.3.3'));
  assert.equal(new URL(requested).searchParams.get('package_name'), 'VTMusicPlayerPro.Win');
  assert.equal(found.version, '1.3.3');
  // The page link follows the store entry that answered, so re-creating the entry does not break it.
  assert.equal(found.pageUrl, 'https://file.vppdangngoan.shop/ung-dung?id=31');
  assert.equal(await checkForUpdate('1.3.2', reply('1.3.2')), null);
});

test('V03 update check stays silent when the server cannot answer', async () => {
  const { checkForUpdate } = load('services/updateCheck.ts', {});
  assert.equal(await checkForUpdate('1.3.2', async () => { throw new Error('offline'); }), null);
  assert.equal(await checkForUpdate('1.3.2', async () => ({ ok: false, json: async () => ({}) })), null);
  assert.equal(await checkForUpdate('1.3.2', async () => ({ ok: true, json: async () => ({ success: true, all_checked: [] }) })), null);
});
