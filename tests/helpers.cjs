// Khung dùng chung cho các tệp test: nạp mô-đun TypeScript trong vm với mock tường minh.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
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

/** `prefs` overrides app preferences, `engine` the audio engine, `session` MediaSessionService, `globals` the vm globals. */
function playerFixture({ prefs = {}, engine: engineOverrides = {}, session = noops, globals = {} } = {}) {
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
    ...Object.fromEntries(['cancelFade', 'setVolume', 'setPlaybackRate', 'stopOutgoing', 'runCrossfade', 'setTrackGain', 'preload', 'discardPreload', 'waitForTail'].map((key) => [key, () => {}])),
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
    ...engineOverrides,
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
    './usePrefsStore': { usePrefsStore: { getState: () => ({ gapless: false, autoplayRelated: false, ...prefs }) } },
    '../services/audioEngine': { audioEngine: engine },
    '../services/mediaSessionService': { MediaSessionService: session },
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
    ...globals,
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

module.exports = { load, storage, track, noops, playerFixture, fakeAudioGraph, loadEngine };
