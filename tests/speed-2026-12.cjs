// Test cho docs/PHAN-TICH-HIEU-NANG-TOC-DO-2026-12-23.md (mã T1–T7).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { load, storage } = require('./helpers.cjs');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

// ---- T1 ----
const BITRATES = { 128: 0x90, 192: 0xb0 };
/** One silent MPEG-1 Layer III frame, 44.1 kHz stereo. */
function frame(kbps) {
  const bytes = Buffer.alloc(Math.floor((144 * kbps * 1000) / 44100));
  bytes.set([0xff, 0xfb, BITRATES[kbps], 0x00]);
  return bytes;
}
function id3(size) {
  const tag = Buffer.alloc(10 + size);
  tag.write('ID3\x03', 'latin1');
  tag[8] = size >> 7;
  tag[9] = size & 127;
  return tag;
}
function infoFrame(frames, bytes) {
  const info = frame(128);
  info.write('Info', 36, 'latin1');
  info.writeUInt32BE(3, 40);
  info.writeUInt32BE(frames, 44);
  info.writeUInt32BE(bytes, 48);
  return info;
}
function adts(count) {
  const size = 200;
  const one = Buffer.alloc(size);
  one.set([0xff, 0xf1, 0x50, 0x80 | (size >> 11), (size >> 3) & 255, ((size & 7) << 5) | 0x1f, 0xfc]);
  return Buffer.concat(Array(count).fill(one));
}
const seconds = (frames, samples = 1152) => (frames * samples) / 44100;
const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 0.06, `${message ?? 'duration'}: ${actual} !== ${expected}`);

async function withFiles(files, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-t1-'));
  try {
    const paths = {};
    for (const [name, data] of Object.entries(files)) fs.writeFileSync(paths[name] = path.join(dir, name), data);
    return await run(paths);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('T1: worker đọc MP3 dài không có phần đầu Xing trong vài giây và đúng thời lượng', async () => {
  const cbr = Buffer.concat([id3(300), ...Array(40000).fill(frame(128))]);
  await withFiles({ 'dai.mp3': cbr, 'ngan.mp3': Buffer.concat(Array(20).fill(frame(128))) }, async (paths) => {
    const worker = new Worker(path.join(root, 'electron', 'metadata-worker.cjs'));
    try {
      const parse = (filePath, limit) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`quá ${limit} ms`)), limit);
        worker.once('message', (message) => { clearTimeout(timer); resolve(message); });
        worker.once('error', reject);
        worker.postMessage({ filePath });
      });
      await parse(paths['ngan.mp3'], 30_000); // starting the thread is not part of the measurement
      const result = await parse(paths['dai.mp3'], 4000);
      near(result.metadata.format.duration, seconds(40000));
      assert.equal(result.metadata.format.sampleRate, 44100);
    } finally {
      await worker.terminate();
    }
  });
});

test('T1: đếm khung đúng với VBR, ADTS, rác giữa tệp và khung cuối bị cụt', async () => {
  const { measureMpegDuration } = require('../electron/mpeg-duration.cjs');
  // The first frames share one bitrate, so a parser that samples only those takes this for CBR.
  const vbr = [...Array(50).fill(frame(128)), ...Array(3000).fill(frame(192))];
  await withFiles({
    'vbr.mp3': Buffer.concat([id3(300), ...vbr]),
    'rac.mp3': Buffer.concat([...Array(100).fill(frame(128)), Buffer.alloc(777, 7), ...Array(100).fill(frame(128)),
      frame(128).subarray(0, 100)]),
    'the.mp3': Buffer.concat([...Array(100).fill(frame(128)), Buffer.from('TAG'), Buffer.alloc(125)]),
    'tho.aac': adts(500),
    'khac.mp3': Buffer.alloc(300_000, 1),
    'rong.mp3': Buffer.alloc(0),
  }, async (paths) => {
    near((await measureMpegDuration(paths['vbr.mp3'])).duration, seconds(3050), 'VBR');
    near((await measureMpegDuration(paths['rac.mp3'])).duration, seconds(200), 'rác');
    near((await measureMpegDuration(paths['the.mp3'])).duration, seconds(100), 'ID3v1');
    near((await measureMpegDuration(paths['tho.aac'])).duration, seconds(500, 1024), 'ADTS');
    assert.equal(await measureMpegDuration(paths['khac.mp3']), null);
    assert.equal(await measureMpegDuration(paths['rong.mp3']), null);
  });
});

test('T1: có phần đầu Info thì không đọc hết tệp', async () => {
  const { measureMpegDuration } = require('../electron/mpeg-duration.cjs');
  const audio = Array(3000).fill(frame(128));
  await withFiles({ 'info.mp3': Buffer.concat([id3(300), infoFrame(3000, 3000 * 417), ...audio]) }, async (paths) => {
    assert.equal(await measureMpegDuration(paths['info.mp3'], { trustHeader: true }), null);
    near((await measureMpegDuration(paths['info.mp3'])).duration, seconds(3000));
  });
});

// ---- T2 ----
test('T2: khởi động không cần tải gì từ mạng để hiện hình', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /fonts\.(googleapis|gstatic)\.com/);
  assert.doesNotMatch(html, /<link[^>]+href="https?:/);
  const css = read('src/index.css');
  const files = [...css.matchAll(/url\('\.\/assets\/fonts\/([^']+)'\)/g)].map((match) => match[1]);
  assert.equal(files.length, 3);
  for (const file of files) assert.equal(read(`src/assets/fonts/${file}`).slice(0, 4), 'wOF2');
});

// ---- T3, T6 ----
test('T3: chỉ mục trả lại ngay khi danh sách không đổi, chỉ đọc lại bài đã đổi', () => {
  const { createSearchIndex } = load('utils/search.ts', {});
  let reads = 0;
  const index = createSearchIndex((item) => { reads++; return [item.title]; });
  const items = Array.from({ length: 100 }, (_, i) => ({ id: String(i), title: `Bài ${i}` }));
  const rows = index.update(items);
  assert.equal(reads, 100);
  assert.equal(index.update(items), rows);
  assert.equal(reads, 100);
  const liked = items.map((item, i) => (i === 5 ? { ...item, isFavorite: true } : item));
  assert.equal(index.update(liked), rows, 'đổi tim không làm mới hàng nào');
  assert.equal(reads, 101);
  const renamed = liked.map((item, i) => (i === 5 ? { ...item, title: 'Khác' } : item));
  const next = index.update(renamed);
  assert.notEqual(next, rows);
  assert.equal(next[5].key.plain, 'khac');
  assert.equal(next[6], rows[6]);
});

test('T3: dựng trước từng phần cho cùng kết quả', () => {
  const { createSearchIndex } = load('utils/search.ts', {});
  let reads = 0;
  const index = createSearchIndex((item) => { reads++; return [item.title]; });
  const items = Array.from({ length: 25 }, (_, i) => ({ id: String(i), title: `Bài ${i}` }));
  for (let at = 0; at < items.length; at += 10) index.warm(items.slice(at, at + 10));
  assert.equal(reads, 25);
  assert.equal(index.update(items).map((row) => row.fields[0]).join(), items.map((item) => item.title).join());
  assert.equal(reads, 25);
});

// ---- T4 ----
function scanFixture(read) {
  return load('utils/fileScanner.ts', {
    '../services/audioStorage': {
      AudioStorage: { isOfflineCopyEnabled: () => false, canStreamFromDisk: () => true },
      getStandardMimeType: () => 'audio/mpeg',
    },
  }, { setTimeout, File, window: { electronAPI: {
    readFileBuffer: async () => new TextEncoder().encode('[00:01]a').buffer,
    readAudioMetadata: read,
  } } }).importScannedMusic;
}
const audioFile = (name) => ({ name, path: `D:/n/${name}`, size: 5, mtimeMs: 1, ctimeMs: 1, isAudio: true, isLyric: false });
const lyricFile = (name) => ({ ...audioFile(name), isAudio: false, isLyric: true });
const nativeResult = { size: 5, mtimeMs: 1, ctimeMs: 1, metadata: { common: {}, format: {} } };
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test('T4: lượt quét cho biết bài nào chắc chắn không có tệp lời', async () => {
  const importScannedMusic = scanFixture(async () => nativeResult);
  const none = [];
  const lyrics = [];
  await importScannedMusic({
    files: [audioFile('a.mp3'), audioFile('b.mp3'), audioFile('c.mp3'), lyricFile('A.LRC'), lyricFile(' b.txt')],
    errors: ['D:/n/c.lrc'],
  }, async (files, options) => {
    none.push(...options.withoutSidecar);
    lyrics.push(...files.filter((file) => file instanceof File).map((file) => file.name));
  });
  // c: its lyric file could not be read during the scan, so the disk is asked again.
  assert.deepEqual(none, []);
  assert.deepEqual(lyrics.sort(), [' b.txt', 'A.LRC']);
  const second = [];
  await importScannedMusic({ files: [audioFile('d.mp3')], errors: [] },
    async (_, options) => { second.push(...options.withoutSidecar); });
  assert.deepEqual(second, ['D:/n/d.mp3']);
});

test('T4: đọc trước lô kế tiếp trong lúc lưu, giữ thứ tự và tiến độ', async () => {
  let reading = 0;
  let peak = 0;
  let started = 0;
  const importScannedMusic = scanFixture(async () => {
    started++;
    peak = Math.max(peak, ++reading);
    await tick();
    reading--;
    return nativeResult;
  });
  const names = Array.from({ length: 100 }, (_, i) => `${String(i).padStart(3, '0')}.mp3`);
  const seen = [];
  const offsets = [];
  let startedWhileSaving = 0;
  await importScannedMusic({ files: names.map(audioFile), errors: [] }, async (files, options) => {
    const before = started;
    await new Promise((resolve) => setTimeout(resolve, 60));
    if (options.batchIndex === 0) startedWhileSaving = started - before;
    seen.push(...files.map((file) => file.name));
    offsets.push(options.offset);
  });
  assert.deepEqual(seen, names);
  assert.deepEqual(offsets, [0, 48, 96]);
  assert.ok(startedWhileSaving > 0, 'lô sau được đọc trong lúc lô trước đang lưu');
  assert.ok(peak <= 4, `tối đa 4 yêu cầu cùng lúc, thực tế ${peak}`);
});

test('T4: lưu lỗi thì dừng quét và báo đúng lỗi đó', async () => {
  let started = 0;
  const importScannedMusic = scanFixture(async () => { started++; await tick(); return nativeResult; });
  const names = Array.from({ length: 200 }, (_, i) => `${i}.mp3`);
  await assert.rejects(importScannedMusic({ files: names.map(audioFile), errors: [] },
    async () => { throw new Error('hết chỗ'); }), /hết chỗ/);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.ok(started <= 96, `chỉ đọc thêm tối đa một lô, thực tế ${started}`);
});

test('T4: bìa của cùng một album chỉ được tra trong kho một lần, và tra lại sau khi bị dọn', async () => {
  const idb = storage();
  let reads = 0;
  const { CoverStore } = load('services/coverStore.ts', {
    'idb-keyval': { ...idb, keys: async () => [...idb.data.keys()], get: async (key) => { reads++; return idb.data.get(key); },
      setMany: async (entries) => { for (const [key, value] of entries) idb.data.set(key, value); } },
  }, { createImageBitmap: async () => { throw new Error('không giải mã được'); }, Date: { now: () => now } });
  let now = 1;
  const bytes = new Uint8Array([1, 2, 3]);
  const id = await CoverStore.saveBytes(bytes);
  const first = reads;
  for (let i = 0; i < 5; i++) assert.equal(await CoverStore.saveBytes(bytes), id);
  assert.equal(reads, first);
  now += 60 * 60_000;
  assert.equal(await CoverStore.prune(new Set()), 2);
  assert.equal(await CoverStore.saveBytes(bytes), id);
  assert.equal(idb.data.size, 2, 'bìa đã dọn được lưu lại');
});

test('T4: mỗi lô của lượt quét được ghi ngay, không chờ hẹn giờ gộp', async () => {
  const saved = [];
  const { useLibraryStore } = load('stores/useLibraryStore.ts', {
    '../services/backup': {}, '../services/smartRules': { isCustomSmartId: () => false },
    '../services/libraryRecords': {
      loadLibraryRecords: async () => ({ tracks: [], playlists: [] }),
      writeLibraryRecords: async (_, next) => { saved.push(next.tracks.length); },
    },
    '../services/metadataService': { MetadataService: {
      needsEnrichment: () => false, markChecked: () => 1,
      parseAudioFile: async (file) => ({ id: file.path, title: file.name, artist: 'A', album: 'B', source: 'local', path: file.path, duration: 1, size: 1 }),
    } },
    '../services/audioStorage': { AudioStorage: { shouldStoreCopy: () => false, deleteAudioBlobs: async () => {} } },
    './useQueueStore': {}, './usePlayerStore': {}, './usePodcastStore': {}, './useStatsStore': {},
    './usePrefsStore': load('stores/usePrefsStore.ts', {}),
    '../services/coverStore': {},
    '../utils/libraryGroups': load('utils/libraryGroups.ts', { './trackMedia': { hasTrackCover: () => false } }),
  }, { window: { setTimeout: () => 1, clearTimeout() {}, addEventListener() {} } });
  const batch = (batchIndex) => useLibraryStore.getState().importFiles(
    [{ name: `${batchIndex}.mp3`, path: `D:/${batchIndex}.mp3`, size: 1, native: {} }],
    { sessionId: 's', batchIndex, batchCount: 2, offset: batchIndex, totalFiles: 2 });
  await batch(0);
  assert.deepEqual(saved, [1]);
  await batch(1);
  assert.deepEqual(saved, [1, 2]);
});

// ---- T7 ----
test('T7: gói cài không kèm node_modules, và mã Electron không cần tới nó', () => {
  const { build } = JSON.parse(read('package.json'));
  assert.ok(build.files.includes('!node_modules/**/*'));
  assert.ok(build.electronLanguages.includes('vi') && build.electronLanguages.includes('en-US'));
  for (const file of fs.readdirSync(path.join(root, 'electron')).filter((name) => name.endsWith('.cjs'))) {
    // Bundled into dist/electron-metadata-worker.cjs by build/build-audio-helper.cjs.
    if (file === 'metadata-worker.cjs') continue;
    for (const [, name] of read(`electron/${file}`).matchAll(/(?:require|import)\('([^']+)'\)/g)) {
      assert.ok(/^(node:|\.|electron$)/.test(name), `${file} cần gói ngoài: ${name}`);
    }
  }
});
