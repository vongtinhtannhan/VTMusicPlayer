// Kiểm thử cho: smart playlist tùy chỉnh, sao lưu/khôi phục, tự phát tiếp, cue sheet.
// Chạy: node --test tests/new-features.cjs
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

function load(path, dependencies = {}) {
  const source = readFileSync(join(__dirname, '..', 'src', path), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), 'Missing mock for ' + name);
      return dependencies[name];
    },
    console, Date, Math, Number, Map, Set, JSON, String,
  }, { filename: path });
  return exports;
}

// Mảng tạo trong vm khác realm nên so sánh qua JSON.
const same = (a, b, message) => assert.equal(JSON.stringify(a), JSON.stringify(b), message);

const smart = load('services/smartRules.ts');
const backup = load('services/backup.ts', { './smartRules': smart });
const autoplay = load('services/autoplay.ts');
const cue = load('services/cue.ts');

const mk = (id, extra = {}) => ({
  id, title: `T${id}`, artist: 'A', album: 'Al', duration: 200, source: 'local', url: '', dateAdded: 1, ...extra,
});

test('N01 smart: lọc theo sao + thể loại, sắp xếp và giới hạn', () => {
  const tracks = [
    mk('1', { rating: 5, genre: 'Rock' }), mk('2', { rating: 3, genre: 'Rock' }),
    mk('3', { rating: 5, genre: 'Pop' }), mk('4', { rating: 4, genre: 'rock band' }),
  ];
  const def = {
    match: 'all', sort: 'rating', limit: 2,
    rules: [{ field: 'rating', op: 'gte', value: 4 }, { field: 'genre', op: 'contains', value: 'rock' }],
  };
  same(smart.evaluateSmartPlaylist(tracks, def, () => 0).map((t) => t.id), ['1', '4']);
  same(smart.evaluateSmartPlaylist(tracks, { ...def, match: 'any', limit: 0 }, () => 0).map((t) => t.id), ['1', '3', '4', '2']);
});

test('N02 smart: lượt nghe, yêu thích, chất lượng, ngày thêm', () => {
  const now = 10 * 86_400_000;
  const tracks = [
    mk('1', { isFavorite: true, isLossless: true, dateAdded: now - 86_400_000 }),
    mk('2', { isHiRes: true, dateAdded: 1 }),
    mk('3', { source: 'radio' }),
  ];
  const plays = (id) => (id === '1' ? 7 : 0);
  const ev = (rules) => smart.evaluateSmartPlaylist(tracks, { match: 'all', sort: 'none', limit: 0, rules }, plays, now).map((t) => t.id);
  same(ev([{ field: 'plays', op: 'gte', value: 5 }]), ['1']);
  same(ev([{ field: 'favorite', op: 'is', value: true }]), ['1']);
  same(ev([{ field: 'quality', op: 'is', value: 'hires' }]), ['2']);
  same(ev([{ field: 'dateAdded', op: 'withinDays', value: 3 }]), ['1']);
  same(ev([]), ['1', '2'], 'radio bị loại, không điều kiện = mọi bài');
});

test('N03 smart: sanitize bỏ dữ liệu sai', () => {
  const clean = smart.sanitizeSmartPlaylists([
    { id: 'bad', name: 'x' },
    { id: 'smart-custom-1', name: 'ok', match: 'any', sort: 'zzz', limit: -5, rules: [
      { field: 'rating', op: 'gte', value: 4 }, { field: 'rating', op: 'contains', value: 'x' }, { field: 'nope', op: 'eq', value: 1 },
    ] },
  ]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].sort, 'none');
  assert.equal(clean[0].limit, 0);
  assert.equal(clean[0].rules.length, 1);
});

test('N04 backup: khứ hồi giữ sao, yêu thích, playlist; bài Subsonic chưa chấm chỉ có trong playlist', () => {
  const old = [
    mk('a', { path: 'C:\\Music\\a.flac', rating: 5, isFavorite: true, genre: 'Jazz', title: 'Đã sửa' }),
    mk('b', { path: 'C:\\Music\\b.flac' }),
    mk('s', { source: 'subsonic' }),
  ];
  const playlists = [{ id: 'pl1', name: 'P', trackIds: ['a', 'b', 's'], createdAt: 1, updatedAt: 1 }];
  const data = backup.buildBackup(old, playlists, [], { vt_music_prefs: '{}' }, '1.0', 5);
  assert.equal(data.tracks.length, 2, 'bài Subsonic chưa chấm không cần bản ghi riêng');
  assert.equal(data.playlists[0].refs.length, 3);

  const parsed = backup.parseBackup(JSON.stringify(data));
  // Thư viện mới: id khác, thẻ gốc, thiếu bài b.
  const fresh = [mk('x1', { path: 'c:\\music\\a.flac', title: 'Gốc' })];
  const result = backup.applyBackup(fresh, [], parsed);
  assert.equal(result.matchedTracks, 1);
  assert.equal(result.unmatchedTracks, 1);
  assert.equal(result.tracks[0].rating, 5);
  assert.equal(result.tracks[0].title, 'Đã sửa');
  assert.equal(result.tracks[0].isFavorite, true);
  assert.equal(result.playlistsAdded, 1);
  same(result.playlists[0].trackIds, ['x1']);
  assert.equal(result.missingPlaylistEntries, 2);
});

test('N05 backup: gộp playlist cùng id, không trùng bài; loại khóa cài đặt lạ', () => {
  const lib = [mk('x1', { path: 'p1' }), mk('x2', { path: 'p2' })];
  const existing = [{ id: 'pl1', name: 'P', trackIds: ['x1'], createdAt: 1, updatedAt: 1 }];
  const data = {
    format: 'vt-music-backup', version: 1, createdAt: 1, tracks: [],
    playlists: [{ id: 'pl1', name: 'P', createdAt: 1, updatedAt: 1, refs: [{ key: 'p:p1', fallbackKey: '' }, { key: 'p:p2', fallbackKey: '' }] }],
    smartPlaylists: [], settings: { vt_music_prefs: '{}', vt_music_subsonic_config: '{"password":"x"}' },
  };
  const parsed = backup.parseBackup(JSON.stringify(data));
  same(Object.keys(parsed.settings), ['vt_music_prefs'], 'không nhận cấu hình Subsonic');
  const result = backup.applyBackup(lib, existing, parsed);
  assert.equal(result.playlistsMerged, 1);
  same(result.playlists[0].trackIds, ['x1', 'x2']);
});

test('N06 backup: từ chối tệp sai định dạng hoặc phiên bản mới', () => {
  assert.throws(() => backup.parseBackup('không phải json'), /JSON/);
  assert.throws(() => backup.parseBackup('{"format":"khac"}'), /không phải tệp sao lưu/);
  assert.throws(() => backup.parseBackup('{"format":"vt-music-backup","version":99}'), /mới hơn/);
});

test('N07 autoplay: loại bài trong hàng đợi, ưu tiên cùng nghệ sĩ, bỏ bài chấm 1 sao', () => {
  const lib = [
    mk('cur', { artist: 'X' }), mk('q', { artist: 'X' }), mk('same', { artist: 'X' }),
    mk('other', { artist: 'Y' }), mk('bad', { artist: 'X', rating: 1 }), mk('rad', { source: 'radio' }),
  ];
  const picked = autoplay.pickRelatedTrack(lib, lib[0], new Set(['cur', 'q']), () => 0);
  assert.equal(picked.id, 'same');
  const none = autoplay.pickRelatedTrack(lib, lib[0], new Set(lib.map((t) => t.id)), () => 0);
  assert.equal(none, null);
});

test('N08 cue: đọc track, thời gian và điểm kết thúc', () => {
  const sheet = cue.parseCue([
    'PERFORMER "Nghệ sĩ"', 'TITLE "Album"', 'FILE "disc.flac" WAVE',
    '  TRACK 01 AUDIO', '    TITLE "Một"', '    INDEX 01 00:00:00',
    '  TRACK 02 AUDIO', '    TITLE "Hai"', '    PERFORMER "Khác"', '    INDEX 00 03:58:00', '    INDEX 01 04:00:37',
  ].join('\r\n'));
  assert.equal(sheet.file, 'disc.flac');
  assert.equal(sheet.tracks.length, 2);
  assert.equal(sheet.tracks[0].performer, 'Nghệ sĩ');
  assert.equal(sheet.tracks[1].performer, 'Khác');
  assert.ok(Math.abs(sheet.tracks[1].start - (240 + 37 / 75)) < 1e-9);
  assert.equal(sheet.tracks[0].end, sheet.tracks[1].start);
  assert.equal(sheet.tracks[1].end, null);
  assert.equal(cue.parseCueTime('01:02:75'), null);
});
