const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { app } = require('electron');
const { readWindowsAudio, onWindowsAudioChange } = require('./windows-audio.cjs');
const { formatDepth, formatCarries, mpvCandidates, isSupportedHeader, EXCLUSIVE_EXTENSIONS } = require('./audio-path.cjs');

const MAX_CACHED_AUDIO_BYTES = 256 * 1024 * 1024;
const LOSSY_CODECS = /^(aac|mp3|mp2|opus|vorbis|wma|ac3|eac3|dts)/i;
const mpvPreference = () => path.join(app.getPath('userData'), 'mpv-executable.json');
let current;
let releaseOutput = Promise.resolve();

async function savedMpv() {
  try {
    const file = JSON.parse(await fs.readFile(mpvPreference(), 'utf8'));
    return path.isAbsolute(file) && path.basename(file).toLowerCase() === 'mpv.exe' && (await fs.stat(file)).isFile() ? file : null;
  } catch { return null; }
}

/** Official mpv build in the WinGet catalogue: a portable zip from github.com/mpv-player/mpv. */
const MPV_WINGET_ID = 'mpv-player.mpv-CI.MSVC';
const WINGET_PACKAGE_PREFIXES = ['mpv-player.mpv', 'shinchiro.mpv'];
const MPV_INSTALL_TIMEOUT_MS = 10 * 60_000;
let installing = null;

/** mpv.exe in WinGet's portable package folders (used when WinGet could not create its Links alias). */
async function wingetPackageMpv() {
  const root = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
  if (!root) return [];
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return []; }
  const found = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !WINGET_PACKAGE_PREFIXES.some((prefix) => entry.name.toLowerCase().startsWith(prefix.toLowerCase()))) continue;
    const dir = path.join(root, entry.name);
    found.push(path.join(dir, 'mpv.exe'));
    try {
      for (const sub of await fs.readdir(dir, { withFileTypes: true })) {
        if (sub.isDirectory()) found.push(path.join(dir, sub.name, 'mpv.exe'));
      }
    } catch { /* unreadable folder */ }
  }
  return found;
}

/** mpv.exe placed next to the app or in its data folder ("mpv" subfolder), for a manual copy. */
function localMpv() {
  return [
    path.join(path.dirname(process.execPath), 'mpv', 'mpv.exe'),
    path.join(app.getPath('userData'), 'mpv', 'mpv.exe'),
  ];
}

/** The first mpv.exe found in a usual install location. */
async function findMpv() {
  for (const file of [...localMpv(), ...mpvCandidates(), ...(await wingetPackageMpv())]) {
    try {
      if ((await fs.stat(file)).isFile()) return await fs.realpath(file);
    } catch { /* try next location */ }
  }
  return null;
}

/** The user's chosen mpv.exe, else the first one found in a usual install location. */
async function configuredMpv() {
  return (await savedMpv()) || findMpv();
}

function wingetExecutable() {
  const local = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'winget.exe');
  return local || 'winget.exe';
}

/**
 * Installs the official mpv build with WinGet (no admin rights needed: it is a portable package
 * for the current user) and returns where it landed. One install at a time.
 */
function installMpv() {
  if (installing) return installing;
  installing = (async () => {
    const before = await findMpv();
    if (before) return { ok: true, path: before };
    const args = ['install', '--id', MPV_WINGET_ID, '--exact', '--source', 'winget', '--scope', 'user',
      '--silent', '--disable-interactivity', '--accept-package-agreements', '--accept-source-agreements'];
    const outcome = await new Promise((resolve) => {
      let output = '';
      let child;
      try {
        child = spawn(wingetExecutable(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch {
        resolve({ missing: true });
        return;
      }
      const timer = setTimeout(() => { child.kill(); resolve({ timeout: true }); }, MPV_INSTALL_TIMEOUT_MS);
      const keep = (chunk) => { output = (output + chunk).slice(-4000); };
      child.stdout.on('data', keep);
      child.stderr.on('data', keep);
      child.on('error', (error) => { clearTimeout(timer); resolve({ missing: error.code === 'ENOENT', output }); });
      child.on('close', (code) => { clearTimeout(timer); resolve({ code, output }); });
    });
    const installed = await findMpv();
    if (installed) {
      await saveMpv(installed).catch(() => null);
      return { ok: true, path: installed };
    }
    if (outcome.missing) return { ok: false, error: 'Máy chưa có WinGet (App Installer). Hãy tải mpv thủ công rồi bấm "Chọn mpv.exe".' };
    if (outcome.timeout) return { ok: false, error: 'Cài mpv quá lâu nên đã dừng. Hãy kiểm tra mạng rồi thử lại.' };
    return { ok: false, error: `Không cài được mpv (WinGet mã ${outcome.code ?? '?'}). Hãy tải thủ công rồi bấm "Chọn mpv.exe".` };
  })().finally(() => { installing = null; });
  return installing;
}

async function saveMpv(file) {
  const actual = await fs.realpath(file);
  if (path.basename(actual).toLowerCase() !== 'mpv.exe' || !(await fs.stat(actual)).isFile()) return null;
  await fs.writeFile(mpvPreference(), JSON.stringify(actual), 'utf8');
  return actual;
}

/** Bits per sample (and whether the samples are float) from the head of a FLAC or WAV file; null for other containers. */
async function readSourceDepth(file, extension) {
  if (extension !== '.flac' && extension !== '.wav') return null;
  const handle = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    if (extension === '.flac') {
      // STREAMINFO starts at byte 8; after 10 bytes of block/frame sizes come 20 bits of rate,
      // 3 of channels-1 and 5 of bits-per-sample-1.
      if (bytesRead < 22 || head.toString('ascii', 0, 4) !== 'fLaC') return null;
      return { bits: (((head[20] & 1) << 4) | (head[21] >> 4)) + 1, float: false };
    }
    let offset = 12;
    while (offset + 8 <= bytesRead) {
      const id = head.toString('ascii', offset, offset + 4);
      const size = head.readUInt32LE(offset + 4);
      if (id === 'fmt ' && offset + 24 <= bytesRead) {
        let tag = head.readUInt16LE(offset + 8);
        const bits = head.readUInt16LE(offset + 22);
        if (tag === 0xFFFE && size >= 26 && offset + 34 <= bytesRead) tag = head.readUInt16LE(offset + 32);
        return { bits, float: tag === 3 };
      }
      offset += 8 + size + (size & 1);
    }
    return null;
  } finally { await handle.close(); }
}

/**
 * Software-side bit-perfect verdict: the stream must reach WASAPI Exclusive with the source's
 * rate and channels, in a sample format that holds every source bit, and nothing in mpv may
 * touch the samples (filters, gain, mute, speed). It cannot see the device, so it is evidence
 * that the app does not alter the signal, not a measurement of the DAC's input.
 */
async function verifyPath(session, source, output, depth) {
  const property = (name) => command(session, ['get_property', name]).catch(() => undefined);
  const [filters, volume, mute, speed, exclusive] = await Promise.all([
    property('af'), property('volume'), property('mute'), property('speed'), property('audio-exclusive'),
  ]);
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok, detail });
  add('exclusive', exclusive === true, exclusive === true ? 'WASAPI Exclusive' : 'Không xác nhận được chế độ Exclusive');
  add('rate', source.samplerate === output.samplerate,
    source.samplerate === output.samplerate ? `${output.samplerate} Hz, không đổi tần số` : `${source.samplerate} Hz → ${output.samplerate} Hz`);
  const sameChannels = source.channels === output.channels && source['channel-count'] === output['channel-count'];
  add('channels', sameChannels, sameChannels ? `${output['channel-count']} kênh, giữ bố cục` : 'Bố cục kênh bị đổi');
  // FLAC/WAV headers give the true depth; other containers fall back to what the decoder produced.
  const known = depth || formatDepth(source.format);
  const carries = known ? formatCarries(output.format, known.bits, known.float) : null;
  const label = depth ? (depth.float ? 'float' : `${depth.bits}-bit`) : `giải mã ${source.format}`;
  add('format', carries,
    carries === null
      ? `Chưa xác định độ sâu bit của tệp (đầu ra ${output.format})`
      : carries
        ? `${label} → ${output.format}, đủ chứa mọi bit`
        : `${label} không vừa định dạng ${output.format}`);
  const untouched = Array.isArray(filters) && filters.length === 0 && volume === 100 && mute === false && speed === 1;
  add('processing', untouched, untouched ? 'Không bộ lọc, âm lượng 100%, tốc độ 1×' : 'mpv đang xử lý tín hiệu (bộ lọc, âm lượng hoặc tốc độ)');
  return { bitPerfect: checks.every((check) => check.ok === true), checks };
}

async function audioFile(session, args, authorizeFile) {
  const extension = path.extname(typeof args.filename === 'string' ? args.filename : '').toLowerCase();
  if (!EXCLUSIVE_EXTENSIONS.includes(extension)) return null;
  if (args.bytes instanceof ArrayBuffer) {
    if (args.bytes.byteLength > MAX_CACHED_AUDIO_BYTES) return null;
    const bytes = Buffer.from(args.bytes);
    if (!isSupportedHeader(bytes, extension)) return null;
    const target = path.join(os.tmpdir(), `vt-audio-${randomUUID()}${extension}`);
    session.tempFile = target;
    try {
      await fs.writeFile(target, bytes, { flag: 'wx' });
    } finally {
      if (current !== session) await fs.unlink(target).catch(() => {});
    }
    return target;
  }
  const original = await authorizeFile(args.path);
  if (!original || path.extname(original).toLowerCase() !== extension) return null;
  const file = await fs.open(original, 'r');
  try {
    const head = Buffer.alloc(12);
    await file.read(head, 0, 12, 0);
    return isSupportedHeader(head, extension) ? original : null;
  } finally { await file.close(); }
}

function stopExclusive(id) {
  const session = current;
  if (!session || (id && session.id !== id)) return releaseOutput;
  current = null;
  clearInterval(session.monitor);
  session.unwatch?.();
  session.socket?.destroy();
  if (session.tempFile && session.child && session.child.exitCode === null) {
    const file = session.tempFile;
    session.child.once('close', () => { void fs.unlink(file).catch(() => {}); });
  } else if (session.tempFile) {
    void fs.unlink(session.tempFile).catch(() => {});
  }
  if (session.child?.pid && session.child.exitCode === null && session.child.signalCode === null) {
    releaseOutput = new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      session.child.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    session.child.kill();
  }
  for (const fail of session.pending.values()) fail(null);
  session.pending.clear();
  return releaseOutput;
}

function connect(pipe) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(pipe);
    socket.once('error', reject);
    socket.once('connect', () => resolve(socket));
  });
}

function command(session, args) {
  return new Promise((resolve, reject) => {
    if (current !== session || !session.socket || session.socket.destroyed) {
      reject(new Error('mpv IPC unavailable'));
      return;
    }
    const id = ++session.sequence;
    const finish = (message) => {
      clearTimeout(timer);
      session.pending.delete(id);
      if (message?.error === 'success') resolve(message.data);
      else reject(new Error(message?.error || 'mpv IPC closed'));
    };
    const timer = setTimeout(() => finish(null), 1800);
    session.pending.set(id, finish);
    session.socket.write(JSON.stringify({ command: args, request_id: id }) + '\n');
  });
}

function send(session, event) {
  if (current === session && session.ready) session.emit({ id: session.id, ...event });
}

function onMessage(session, line) {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.request_id !== undefined) session.pending.get(message.request_id)?.(message);
  if (message.event === 'property-change') {
    if (message.name === 'time-pos' && Number.isFinite(message.data)) {
      send(session, { type: 'time', position: message.data });
    }
  }
  if (message.event === 'end-file') {
    if (!session.ready) session.failed = true;
    else if (message.reason === 'eof') {
      send(session, { type: 'ended' });
      stopExclusive(session.id);
    } else if (message.reason === 'error' || message.reason === 'unknown') {
      interrupt(session, 'Thiết bị Exclusive không còn phát được. Bấm Phát để tiếp tục ở chế độ chia sẻ.');
    }
  }
}

function interrupt(session, reason) {
  send(session, { type: 'interrupted', reason });
  stopExclusive(session.id);
}

async function checkOutput(session) {
  if (session.checking || current !== session) return;
  session.checking = true;
  try {
    const snapshot = await readWindowsAudio(session.child.pid);
    if (snapshot && !snapshot.endpoints.some((device) => device.id === session.deviceId)) {
      interrupt(session, 'Thiết bị Exclusive đã ngắt kết nối. Bấm Phát để tiếp tục ở chế độ chia sẻ.');
      return;
    }
    if (await command(session, ['get_property', 'current-ao']) !== 'wasapi') {
      throw new Error('WASAPI output unavailable');
    }
  } catch {
    if (current === session) interrupt(session, 'Mất đường phát Exclusive. Bấm Phát để tiếp tục ở chế độ chia sẻ.');
  } finally { session.checking = false; }
}

async function startExclusive(args, authorizeFile, emit) {
  stopExclusive();
  const session = { id: args.id, emit, sequence: 0, pending: new Map(), ready: false };
  current = session;
  const fail = (reason, needsCopy = false) => {
    stopExclusive(session.id);
    return { ok: false, reason, needsCopy };
  };

  try {
    await releaseOutput;
    if (current !== session) return fail('Đã hủy mở thiết bị.');
    const executable = await configuredMpv();
    if (!executable) return fail('Chưa có mpv.exe. Mở Thiết bị và đường tín hiệu để cài hoặc chọn mpv.');
    const file = await audioFile(session, args, authorizeFile);
    if (!file) return fail('Không mở được bản FLAC/WAV gốc.', !args.bytes);
    const snapshot = await readWindowsAudio();
    if (current !== session) return fail('Đã hủy mở thiết bị.');
    const device = snapshot?.endpoints.find((item) => item.id === (args.deviceId || snapshot.defaultId));
    if (!device) return fail('Thiết bị đầu ra đã chọn không khả dụng.');
    session.deviceId = device.id;

    const pipe = `\\\\.\\pipe\\vt-audio-${randomUUID()}`;
    const child = spawn(executable, [
      '--no-config', '--load-scripts=no', '--input-media-keys=no', '--terminal=no',
      '--no-video', '--ytdl=no', '--idle=yes', '--pause=yes', '--gapless-audio=no',
      '--ao=wasapi', '--audio-exclusive=yes', '--audio-fallback-to-null=no',
      '--audio-channels=auto', '--replaygain=no', '--volume=100',
      `--audio-device=wasapi/${device.id.replace(/^\{0\.0\.0\.00000000\}\./, '')}`,
      `--input-ipc-server=${pipe}`,
    ], { windowsHide: true, stdio: 'ignore' });
    session.child = child;
    child.once('error', () => { session.failed = true; });
    child.once('exit', () => {
      session.failed = true;
      if (current === session && session.ready) interrupt(session, 'mpv đã dừng. Bấm Phát để tiếp tục ở chế độ chia sẻ.');
    });

    for (let attempt = 0; attempt < 40 && current === session && !session.failed; attempt++) {
      try {
        session.socket = await connect(pipe);
        break;
      } catch { await delay(75); }
    }
    if (current !== session || !session.socket || session.failed) {
      session.socket?.destroy();
      return fail('Không kết nối được với mpv.');
    }
    session.socket.on('close', () => {
      if (current === session && session.ready) interrupt(session, 'Mất kết nối với mpv. Bấm Phát để tiếp tục ở chế độ chia sẻ.');
    });
    createInterface({ input: session.socket }).on('line', (line) => onMessage(session, line));
    await command(session, ['observe_property', 1, 'time-pos']);
    await command(session, ['loadfile', file, 'replace']);

    const property = (name) => command(session, ['get_property', name]).catch(() => null);
    for (let attempt = 0; attempt < 30 && current === session && !session.failed; attempt++) {
      const [driver, source, output, duration, codec] = await Promise.all([
        property('current-ao'), property('audio-params'), property('audio-out-params'), property('duration'),
        property('audio-codec-name'),
      ]);
      if (driver === 'wasapi' && source?.samplerate && output?.samplerate && Number.isFinite(duration)) {
        if (source.samplerate !== output.samplerate || source.channels !== output.channels) {
          return fail('WASAPI cần đổi tần số hoặc bố cục kênh của bài.');
        }
        if (current !== session || session.failed) break;
        const depth = await readSourceDepth(file, path.extname(file).toLowerCase()).catch(() => null);
        const verdict = await verifyPath(session, source, output, depth).catch(() => null);
        if (current !== session || session.failed) break;
        session.ready = true;
        // Device events trigger a check at once; the timer is only a slow safety net.
        session.monitor = setInterval(() => { void checkOutput(session); }, 6000);
        session.unwatch = onWindowsAudioChange(() => { void checkOutput(session); });
        return {
          ok: true, duration, endpointId: device.id, endpointName: device.name,
          decoded: { sampleRate: source.samplerate, channels: source['channel-count'], format: source.format },
          output: { sampleRate: output.samplerate, channels: output['channel-count'], format: output.format },
          sourceDepth: depth,
          codec: typeof codec === 'string' ? codec : null,
          lossy: typeof codec === 'string' && LOSSY_CODECS.test(codec),
          verdict,
        };
      }
      await delay(120);
    }
    return fail('Thiết bị đang bận hoặc driver từ chối mở WASAPI Exclusive.');
  } catch (error) {
    console.warn('[WASAPI]', error.code || error.message);
    return fail('Không khởi tạo được WASAPI Exclusive.');
  }
}

async function controlExclusive(id, action, value) {
  const session = current;
  if (session?.id !== id || !session.ready) return false;
  let args;
  if (action === 'play' || action === 'pause') args = ['set_property', 'pause', action === 'pause'];
  else if (action === 'seek' && Number.isFinite(value) && value >= 0) args = ['seek', value, 'absolute+exact'];
  else return false;
  try {
    await command(session, args);
    return current === session;
  } catch { return false; }
}

module.exports = { configuredMpv, saveMpv, installMpv, startExclusive, stopExclusive, controlExclusive, exclusivePid: () => current?.child?.pid };
