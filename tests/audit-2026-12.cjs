// Test hồi quy cho đợt sửa theo docs/BAO-CAO-LOI-HIEU-NANG-HIEU-UNG-2026-12-22.md (mã L.. / H.. khớp báo cáo).
// Chạy: node --test tests/audit-2026-12.cjs
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { load, storage, track, playerFixture, fakeAudioGraph, loadEngine } = require('./helpers.cjs');

const same = (a, b, ...message) => assert.equal(JSON.stringify(a), JSON.stringify(b), ...message);
const settle = async (turns = 20) => { for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve)); };
const local = (id, extra = {}) => ({ ...track, id, title: id, source: 'local', path: `C:/${id}.mp3`, ...extra });

/** Two different-album local tracks in the queue, the first one playing. */
async function playing(options) {
  const f = playerFixture(options);
  const first = local('one');
  const second = { ...local('two', { album: 'Khác' }), source: 'subsonic' };
  f.queue.queue = [first, second];
  f.queue.currentTrack = first;
  f.advanced = 0;
  f.queue.nextTrack = () => {
    f.advanced++;
    f.queue.currentTrack = second;
    f.queue.currentIndex = 1;
    return second;
  };
  const pending = f.player.playTrack({ ...first, source: 'radio' });
  await f.opening;
  f.resolveUrl();
  await pending;
  return f;
}

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
}

test('L1: không dùng window.prompt (Electron ném lỗi)', () => {
  const offenders = sourceFiles(join(__dirname, '..', 'src')).filter((file) => /window\.prompt\(/.test(readFileSync(file, 'utf8')));
  same(offenders, []);
});

test('L1: hộp nhập tên trả về chữ đã cắt khoảng trắng, hoặc null khi hủy / để trống', async () => {
  const { usePromptStore, askText } = load('stores/usePromptStore.ts', {});
  const answer = async (value) => {
    const pending = askText({ title: 'Tên' });
    usePromptStore.getState().answer(value);
    return pending;
  };
  assert.equal(await answer('  Nhạc chill '), 'Nhạc chill');
  assert.equal(await answer('   '), null);
  assert.equal(await answer(null), null);
  assert.equal(usePromptStore.getState().request, null);
  // Mở câu hỏi mới khi câu cũ còn treo: câu cũ coi như hủy, không treo mãi.
  const old = askText({ title: 'Cũ' });
  const next = askText({ title: 'Mới' });
  assert.equal(await old, null);
  usePromptStore.getState().answer('ok');
  assert.equal(await next, 'ok');
});

function libraryFixture(initial, { blobs = new Map(), parsed } = {}) {
  let disk = structuredClone(initial);
  const pruned = [];
  const { useLibraryStore, flushLibrary } = load('stores/useLibraryStore.ts', {
    '../services/backup': {}, '../services/smartRules': { isCustomSmartId: () => false },
    '../services/libraryRecords': {
      loadLibraryRecords: async () => structuredClone(disk),
      writeLibraryRecords: async (_, next) => { disk = structuredClone(next); },
    },
    '../services/metadataService': { MetadataService: { needsEnrichment: () => false, markChecked: () => 1, parseAudioFile: async () => parsed } },
    '../services/audioStorage': { AudioStorage: {
      shouldStoreCopy: () => false,
      getAudioBlob: async (id) => blobs.get(id),
      saveAudioBlob: async (id, blob) => { blobs.set(id, blob); return true; },
      deleteAudioBlobs: async (ids) => { for (const id of ids) blobs.delete(id); },
    } },
    './useQueueStore': { useQueueStore: { getState: () => ({ currentTrack: null, queue: [], refreshTrack() {}, removeTracksById: () => ({ wasCurrent: false }) }) } },
    './usePlayerStore': { usePlayerStore: { getState: () => ({ isPlaying: false }) } },
    './usePodcastStore': {}, './useStatsStore': { useStatsStore: { getState: () => ({ trackMap: {} }) } },
    './usePrefsStore': load('stores/usePrefsStore.ts', {}),
    '../services/coverStore': { CoverStore: { prune: async (referenced) => { pruned.push([...referenced]); } } },
    '../utils/libraryGroups': load('utils/libraryGroups.ts', { './trackMedia': { hasTrackCover: () => false } }),
  }, { File });
  return { state: useLibraryStore.getState, flushLibrary, blobs, pruned, disk: () => disk };
}

test('L2: quét lại thư mục giữ số sao của bài', async () => {
  const f = libraryFixture({ tracks: [local('a', { rating: 4, isFavorite: true })], playlists: [] },
    { parsed: local('new', { path: 'C:/a.mp3', sampleRate: 44100 }) });
  await f.state().initLibrary();
  const file = new File(['x'], 'a.mp3');
  Object.defineProperty(file, 'path', { value: 'C:/a.mp3' });
  await f.state().importFiles([file], undefined, { refreshMetadata: true });
  const [updated] = f.state().tracks;
  assert.equal(updated.sampleRate, 44100, 'thẻ đã được đọc lại');
  assert.equal(updated.id, 'a');
  assert.equal(updated.rating, 4);
});

test('L13: hoàn tác xóa bài trả lại đúng vị trí, playlist và bản sao âm thanh', async () => {
  const f = libraryFixture({
    tracks: [local('a'), local('b', { coverId: 'cv' }), local('c')],
    playlists: [{ id: 'p', name: 'P', trackIds: ['c', 'b', 'a'], createdAt: 1, updatedAt: 1 }],
  }, { blobs: new Map([['b', 'BYTES']]) });
  await f.state().initLibrary();
  const undo = await f.state().removeTrackWithUndo('b');
  same(f.state().tracks.map((t) => t.id), ['a', 'c']);
  same(f.state().playlists[0].trackIds, ['c', 'a']);
  assert.equal(f.blobs.has('b'), false);
  assert.ok(f.pruned.at(-1).includes('cv'), 'ảnh bìa còn được giữ trong lúc có thể hoàn tác');
  await undo();
  same(f.state().tracks.map((t) => t.id), ['a', 'b', 'c']);
  same(f.state().playlists[0].trackIds, ['c', 'b', 'a']);
  assert.equal(f.blobs.get('b'), 'BYTES');
  await undo();
  assert.equal(f.state().tracks.length, 3, 'bấm hai lần không nhân đôi bài');
  same(f.disk().tracks.map((t) => t.id), ['a', 'b', 'c']);
});

test('L13: hoàn tác xóa playlist', async () => {
  const lists = ['p1', 'p2', 'p3'].map((id) => ({ id, name: id, trackIds: ['a'], createdAt: 1, updatedAt: 1 }));
  const f = libraryFixture({ tracks: [local('a')], playlists: lists });
  await f.state().initLibrary();
  const undo = await f.state().deletePlaylistWithUndo('p2');
  same(f.state().playlists.map((p) => p.id), ['p1', 'p3']);
  await undo();
  await undo();
  same(f.state().playlists.map((p) => p.id), ['p1', 'p2', 'p3']);
});

const smart = load('services/smartRules.ts', {});
const backup = load('services/backup.ts', { './smartRules': smart });
const SUB = (server, raw) => `subsonic_v2:${encodeURIComponent(JSON.stringify([server, 'user-bi-mat']))}:${raw}`;

test('L3: sao lưu giữ bài Subsonic trong playlist, sao và yêu thích mà không lộ máy chủ hay tài khoản', () => {
  const remote = { ...track, path: undefined, source: 'subsonic' };
  const tracks = [
    local('l'),
    { ...remote, id: SUB('https://nhac.example', 's1'), title: 'S1', rating: 5, isFavorite: true },
    { ...remote, id: SUB('https://nhac.example', 's2'), title: 'S2' },
  ];
  const playlists = [{ id: 'p', name: 'P', trackIds: [tracks[0].id, tracks[1].id, tracks[2].id, 'da-xoa'], createdAt: 1, updatedAt: 1 }];
  const data = backup.buildBackup(tracks, playlists, [], {}, '1');
  assert.equal(data.playlists[0].refs.length, 3);
  assert.equal(data.omittedEntries, 1, 'mục không sao lưu được phải được đếm');
  assert.doesNotMatch(JSON.stringify(data), /nhac\.example|user-bi-mat/);

  // Cùng máy chủ nhưng đổi địa chỉ (IP nội bộ → tên miền): vẫn khớp theo id bài trên máy chủ.
  const moved = tracks.map((t) => (t.source === 'subsonic' ? { ...t, id: t.id.replace('nhac', 'home'), rating: undefined, isFavorite: undefined, title: 'Tên từ máy chủ' } : t));
  const result = backup.applyBackup(moved, [], backup.parseBackup(JSON.stringify(data)));
  same(result.playlists[0].trackIds, moved.map((t) => t.id));
  assert.equal(result.tracks[1].rating, 5);
  assert.equal(result.tracks[1].isFavorite, true);
  assert.equal(result.tracks[1].title, 'Tên từ máy chủ', 'thẻ của bài Subsonic do máy chủ quyết định');
});

function backupIo(db, localData) {
  const saved = [];
  const localStorage = { getItem: (key) => localData.get(key) ?? null, setItem: (key, value) => localData.set(key, value) };
  const io = load('services/backupIo.ts', {
    './backup': backup,
    'idb-keyval': { ...db, keys: async () => [...db.data.keys()] },
    '../stores/useLibraryStore': { flushLibrary: async () => {}, useLibraryStore: { getState: () => ({
      initLibrary: async () => {}, tracks: [], playlists: [],
      restoreFromBackup: async () => ({ matchedTracks: 0, unmatchedTracks: 0, playlistsAdded: 0, playlistsMerged: 0, missingPlaylistEntries: 0 }),
    }) } },
    '../stores/useSmartPlaylistStore': { useSmartPlaylistStore: { getState: () => ({ items: [], replaceAll() {} }) } },
  }, {
    localStorage, __APP_VERSION__: '1',
    Blob: class { constructor([text]) { saved.push(text); } },
    URL: { createObjectURL: () => '', revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }) },
  });
  return { io, saved };
}

test('L3: cài đặt lưu trong IndexedDB (EQ, podcast…) có trong bản sao lưu và được khôi phục đúng chỗ', async () => {
  const eq = { isEnabled: true, activePresetName: 'Rock', gains: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] };
  const channels = [{ id: 'c', title: 'Kênh', episodes: [] }];
  const db = storage([
    ['vt_music_equalizer', eq], ['vt_music_podcast_channels', channels],
    ['vt_music_podcast_progress_ep1', { position: 42 }], ['vt_music_lyrics_translation_enabled', false],
    ['vt_music_subsonic_config', { password: 'bi-mat' }], ['vt_autoeq_index', { text: 'cache' }],
  ]);
  const source = backupIo(db, new Map([['vt_music_prefs', '{"gapless":true}'], ['vt_music_radio_meta', '{}']]));
  await source.io.exportLibraryBackup();
  const [text] = source.saved;
  assert.doesNotMatch(text, /bi-mat|vt_autoeq_index/);

  const emptyDb = storage([]);
  const emptyLocal = new Map();
  const target = backupIo(emptyDb, emptyLocal);
  const summary = await target.io.importLibraryBackup({ size: text.length, text: async () => text });
  same(emptyDb.data.get('vt_music_equalizer'), eq);
  same(emptyDb.data.get('vt_music_podcast_channels'), channels);
  same(emptyDb.data.get('vt_music_podcast_progress_ep1'), { position: 42 });
  assert.equal(emptyDb.data.get('vt_music_lyrics_translation_enabled'), false);
  assert.equal(emptyLocal.get('vt_music_prefs'), '{"gapless":true}');
  assert.equal(emptyLocal.has('vt_music_radio_meta'), true);
  assert.equal(summary.settingsRestored, 6);
});

test('L3: dữ liệu IndexedDB lạ hoặc sai kiểu trong tệp bị bỏ, tệp cũ vẫn đọc được', () => {
  const base = { format: 'vt-music-backup', version: 1, createdAt: 1, tracks: [], playlists: [], smartPlaylists: [], settings: {} };
  same(backup.parseBackup(JSON.stringify(base)).dbSettings, {});
  const parsed = backup.parseBackup(JSON.stringify({ ...base, dbSettings: {
    vt_music_equalizer: 'x', vt_music_podcast_channels: { a: 1 }, vt_music_subsonic_config: { password: 'x' },
    vt_music_podcast_progress_ok: { position: 1 }, vt_music_lyrics_fallback_sources: true,
  } }));
  same(Object.keys(parsed.dbSettings).sort(), ['vt_music_lyrics_fallback_sources', 'vt_music_podcast_progress_ok']);
});

test('L6: hết giờ hẹn ngủ thì dừng, kể cả khi bài đổi trong 3 giây nhỏ dần', async () => {
  let tick;
  let finishFade;
  const f = await playing({
    engine: {
      isFading: () => false,
      fadeVolume: () => new Promise((resolve) => { finishFade = resolve; }),
      cancelFade: () => { const done = finishFade; finishFade = undefined; done?.(false); },
    },
    globals: {
      clearInterval() { tick = undefined; },
      window: { setTimeout, clearTimeout, addEventListener() {}, setInterval: (fn) => { tick = fn; return 1; } },
    },
  });
  f.player.startSleepTimer(1);
  for (let i = 0; i < 60; i++) tick();
  assert.ok(finishFade, 'đang nhỏ dần');
  const change = f.player.playTrack({ ...track, id: 'b' });
  await settle();
  f.resolveUrl();
  await change;
  assert.equal(f.audio.paused, true);
  assert.equal(f.state().isPlaying, false);
  assert.equal(f.engineVolume(), f.state().volume, 'âm lượng trở lại cho lần phát sau');
});

test('L6: đặt hẹn giờ mới trong lúc đang nhỏ dần thì không dừng nhạc', async () => {
  let tick;
  let finishFade;
  const f = await playing({
    engine: {
      isFading: () => false,
      fadeVolume: () => new Promise((resolve) => { finishFade = resolve; }),
      setVolume: () => { const done = finishFade; finishFade = undefined; done?.(false); },
    },
    globals: {
      clearInterval() { tick = undefined; },
      window: { setTimeout, clearTimeout, addEventListener() {}, setInterval: (fn) => { tick = fn; return 1; } },
    },
  });
  f.player.startSleepTimer(1);
  for (let i = 0; i < 60; i++) tick();
  f.player.startSleepTimer(30);
  await settle();
  assert.equal(f.audio.paused, false);
});

async function loopNearEnd(options) {
  const f = await playing(options);
  f.tick(160);
  f.player.cycleAbLoop();
  f.tick(177);
  f.player.cycleAbLoop();
  same(f.state().abLoop, { a: 160, b: 177 });
  return f;
}

test('L7: lặp A–B sát cuối bài không bị crossfade kéo sang bài sau', async () => {
  const f = await loopNearEnd({ engine: { canCrossfade: () => true } });
  f.player.setCrossfadeSeconds(5);
  f.tick(176.5);
  await settle();
  assert.equal(f.advanced, 0);
  f.tick(177.1);
  assert.equal(f.state().currentTime, 160);
  same(f.state().abLoop, { a: 160, b: 177 });
});

test('L7: điểm B ngay cuối bài: bài kết thúc thì quay về A chứ không sang bài sau', async () => {
  const f = await playing();
  f.tick(170);
  f.player.cycleAbLoop();
  f.tick(179.95);
  f.player.cycleAbLoop();
  f.audio.onended({ isTrusted: true });
  await settle();
  assert.equal(f.advanced, 0);
  assert.equal(f.state().currentTime, 170);
  assert.equal(f.audio.paused, false);
});

test('L8: nút tua ±10 giây của hệ điều hành tua tương đối', async () => {
  const handlers = {};
  const { MediaSessionService } = load('services/mediaSessionService.ts', {}, {
    MediaMetadata: class {},
    navigator: { mediaSession: { setActionHandler: (name, handler) => { handlers[name] = handler; } } },
  });
  const f = await playing({ session: MediaSessionService });
  f.tick(100);
  handlers.seekforward({ seekOffset: 15 });
  assert.equal(f.state().currentTime, 115);
  f.tick(100);
  handlers.seekbackward({});
  assert.equal(f.state().currentTime, 90);
  f.tick(4);
  handlers.seekbackward({});
  assert.equal(f.state().currentTime, 0);
});

test('L9: gapless nạp sẵn bài sau, rồi nối bằng waitForTail thay vì chồng âm', async () => {
  const calls = [];
  const f = await playing({
    prefs: { gapless: true },
    engine: {
      canCrossfade: () => true,
      preload: (url) => calls.push(`preload ${url}`),
      waitForTail: async () => { calls.push('wait'); },
      runCrossfade: (seconds) => calls.push(`fade ${seconds}`),
      play: async function () { calls.push('play'); },
    },
  });
  calls.length = 0;
  f.tick(100);
  await settle();
  same(calls, []);
  f.tick(172);
  await settle();
  f.resolveUrl();
  await settle();
  same(calls, ['preload https://example.invalid/audio']);
  f.tick(173);
  await settle();
  assert.equal(calls.length, 1, 'chỉ nạp một lần');
  f.tick(179.6);
  await settle();
  f.resolveUrl();
  await settle();
  same(calls.slice(1), ['wait', 'play']);
  assert.equal(f.advanced, 1);
});

test('L9: tạm dừng trong lúc chờ đuôi bài cũ thì bài mới không tự phát', async () => {
  let release;
  const f = await playing({
    prefs: { gapless: true },
    engine: { canCrossfade: () => true, preload() {}, waitForTail: () => new Promise((resolve) => { release = resolve; }) },
  });
  f.tick(179.6);
  await settle();
  f.resolveUrl();
  await settle();
  const plays = f.plays();
  f.player.pause();
  release();
  await settle();
  assert.equal(f.plays(), plays);
  assert.equal(f.state().isPlaying, false);
  assert.equal(f.state().isLoading, false);
});

test('L9: engine giữ nguyên deck đã nạp sẵn và chờ đúng phần đuôi còn lại', async () => {
  const graph = fakeAudioGraph();
  graph.Audio = class {
    constructor() { this.paused = true; this.readyState = 4; this.loads = 0; this.attrs = {}; this.listeners = {}; this.volume = 1; this.playbackRate = 1; this.currentTime = 0; this.duration = 200; }
    set src(value) { this.attrs.src = value; this.loads++; }
    get src() { return this.attrs.src; }
    getAttribute(name) { return this.attrs[name] ?? null; }
    removeAttribute(name) { delete this.attrs[name]; }
    load() { this.loads++; }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    removeEventListener(name) { delete this.listeners[name]; }
  };
  const engine = loadEngine(graph);
  engine.load('vtmedia://track/one');
  await engine.play();
  const tail = engine.getAudioElement();
  engine.preload('vtmedia://track/two');
  assert.equal(engine.getAudioElement(), tail, 'nạp sẵn không đổi deck đang phát');
  tail.currentTime = 199.8;
  engine.beginCrossfade();
  const next = engine.getAudioElement();
  assert.notEqual(next, tail);
  engine.load('vtmedia://track/two');
  assert.equal(next.loads, 1, 'không tải lại');
  const started = performance.now();
  await engine.waitForTail();
  const waited = performance.now() - started;
  assert.ok(waited > 120 && waited < 900, `chờ ${waited} ms cho đuôi 200 ms`);
  assert.equal(tail.paused, false, 'đuôi được phát hết, không bị cắt');
  tail.listeners.ended();
  assert.equal(tail.src, undefined);
});

test('L11: thẻ [offset:] dời cả dòng lẫn từng từ (dương = lời hiện sớm hơn)', () => {
  const { parseLrc } = load('services/lyrics/parsers.ts', {});
  const lines = parseLrc('[00:10.00]<00:10.00>Một <00:11.00>hai\n[offset:+2000]\n[00:01.00]đầu');
  same(lines.map((l) => l.time), [0, 8]);
  same(lines[1].words.map((w) => w.time), [8, 9]);
  assert.equal(parseLrc('[offset:-500]\n[00:10.00]a')[0].time, 10.5);
  assert.equal(parseLrc('[offset:abc]\n[00:10.00]a')[0].time, 10);
});

test('L12: giảm âm lượng bằng phím khi đang tắt tiếng vẫn tắt tiếng; tăng thì bật lại', async () => {
  const f = await playing();
  f.player.setVolume(0.8);
  f.player.toggleMute();
  f.player.nudgeVolume(-0.05);
  assert.equal(f.state().isMuted, true);
  assert.equal(f.engineVolume(), 0);
  assert.ok(Math.abs(f.state().volume - 0.75) < 1e-9);
  f.player.nudgeVolume(0.05);
  assert.equal(f.state().isMuted, false);
  assert.ok(Math.abs(f.engineVolume() - 0.8) < 1e-9);
});

test('H3: đếm smart playlist không cần sắp xếp, và biết playlist nào phụ thuộc lượt nghe', () => {
  const tracks = [local('a', { rating: 5 }), local('b', { rating: 1 }), local('c', { rating: 4 }), { ...track, id: 'r' }];
  const def = { match: 'all', rules: [{ field: 'rating', op: 'gte', value: 4 }], sort: 'rating', limit: 0 };
  assert.equal(smart.countSmartPlaylist(tracks, def, () => 0), 2);
  assert.equal(smart.countSmartPlaylist(tracks, { ...def, limit: 1 }, () => 0), 1);
  assert.equal(smart.usesPlayCount(def), false);
  assert.equal(smart.usesPlayCount({ ...def, sort: 'plays' }), true);
  assert.equal(smart.usesPlayCount({ ...def, rules: [{ field: 'plays', op: 'gte', value: 1 }] }), true);
});

test('H4: đổi sao chỉ làm mới đúng nhóm đó; đổi album thì nhóm lại', () => {
  const groups = load('utils/libraryGroups.ts', { './trackMedia': { hasTrackCover: () => false } });
  let builds = 0;
  const cached = groups.createGroupCache((tracks) => { builds++; return groups.groupAlbums(tracks); }, (t) => groups.albumKey(t.album));
  const tracks = [local('a', { album: 'X' }), local('b', { album: 'Y' }), local('c', { album: 'X' })];
  const first = cached(tracks);
  assert.equal(cached(tracks), first);
  const rated = tracks.map((t) => (t.id === 'c' ? { ...t, rating: 5 } : t));
  const second = cached(rated);
  assert.equal(builds, 1);
  assert.equal(second[1], first[1], 'nhóm không đổi giữ nguyên object');
  assert.notEqual(second[0], first[0]);
  assert.equal(second[0].tracks.find((t) => t.id === 'c').rating, 5);
  const moved = rated.map((t) => (t.id === 'c' ? { ...t, album: 'Y' } : t));
  same(cached(moved).map((g) => g.tracks.length), [1, 2]);
  assert.equal(builds, 2);
  assert.equal(cached(moved.slice(1)).length, 1);
  assert.equal(builds, 3);
});

test('L3: mức EQ và hiệu ứng vô lý trong tệp sao lưu bị chặn trước khi tới loa', () => {
  const parse = (dbSettings) => backup.parseBackup(JSON.stringify({
    format: 'vt-music-backup', version: 1, createdAt: 1, tracks: [], playlists: [], smartPlaylists: [], settings: {}, dbSettings,
  })).dbSettings;
  same(parse({ vt_music_equalizer: { isEnabled: true, gains: [99, -99, 'x', null, 5, 0, 0, 0, 0, 0] } }).vt_music_equalizer.gains,
    [12, -12, 0, 0, 5, 0, 0, 0, 0, 0]);
  same(parse({ vt_music_equalizer: { gains: [1, 2] } }), {});
  same(parse({ vt_music_audio_effects: { tubeDrive: 9000, spatialWidth: 'x', isTubeWarmthEnabled: true } }).vt_music_audio_effects,
    { tubeDrive: 100, isTubeWarmthEnabled: true });
  const channel = { id: 'c', title: 'Kênh', episodes: [{ id: 'e' }] };
  same(parse({ vt_music_podcast_channels: [channel, null, { id: 'x' }, 'y'] }).vt_music_podcast_channels, [channel]);
});
