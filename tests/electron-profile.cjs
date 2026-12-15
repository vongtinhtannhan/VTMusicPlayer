// Production Electron telemetry. Run only against an isolated copy of userData.
// VT_PROFILE_DIR: copied profile; VT_PROFILE_OUTPUT: raw evidence directory.
// Write control.json there: {"phase":"idle"}; finish: {"stop":true}.
// UI actions are performed manually or through the computer-use tool, not this script.
const { app, BrowserWindow, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

if (!process.env.VT_PROFILE_DIR || !process.env.VT_PROFILE_OUTPUT) throw new Error('An isolated profile and output directory are required.');
const profile = path.resolve(process.env.VT_PROFILE_DIR);
const output = path.resolve(process.env.VT_PROFILE_OUTPUT);
const realProfile = path.join(app.getPath('appData'), 'vt-music-player');
if (profile.toLowerCase() === realProfile.toLowerCase()) throw new Error('Do not profile the original userData directory.');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', profile);
app.setPath('sessionData', profile);
process.env.NODE_ENV = 'production';
const WORLD = 19471;
const samples = [];
let window, timer, sampling = false, debuggerAttached = false;
const started = Date.now();
const rawFile = path.join(output, 'samples.jsonl');
fs.writeFileSync(rawFile, '');
const inRenderer = (code) => window.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]);
const quantile = (values, fraction) => values.length ? [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * fraction)] : null;
const average = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

function saveSummary() {
  const phases = {};
  for (const phase of new Set(samples.map((sample) => sample.phase))) {
    // Exclude two settling samples after every phase transition.
    const rows = samples.filter((sample) => sample.phase === phase).slice(2);
    const field = (name) => rows.map((row) => row[name]).filter(Number.isFinite);
    phases[phase] = { samples: rows.length, cpuCorePercentMean: average(field('cpuCorePercent')),
      cpuMachinePercentMean: average(field('cpuMachinePercent')), cpuCorePercentP95: quantile(field('cpuCorePercent'), .95),
      workingSetMiBMean: average(field('workingSetMiB')), workingSetMiBMax: Math.max(0, ...field('workingSetMiB')),
      privateMiBMean: average(field('privateMiB')), privateMiBMax: Math.max(0, ...field('privateMiB')),
      jsHeapMiBMean: average(field('jsHeapMiB')), rafFpsMedian: quantile(field('rafFps'), .5),
      frameIntervalP95Ms: quantile(field('frameIntervalP95Ms'), .95),
      longTasks: rows.reduce((sum, row) => sum + (row.longTasks || 0), 0),
      longTaskMs: rows.reduce((sum, row) => sum + (row.longTaskMs || 0), 0) };
  }
  fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify({ generatedAt: new Date().toISOString(),
    electron: process.versions.electron, chrome: process.versions.chrome, logicalCpus: os.cpus().length,
    cpu: os.cpus()[0]?.model, ramGiB: os.totalmem() / 1024 ** 3, phases,
    notes: 'CPU sum: 100%=one logical CPU. Machine CPU divides by logical CPUs. WSS sums process working sets and can double-count shared pages. FPS is visible renderer rAF delivery, not presented GPU frames. Two settling samples excluded per phase.' }, null, 2));
}

async function dataset() {
  const records = await inRenderer(`(async () => {
    const names = (await indexedDB.databases()).map(db => db.name);
    const read = async (dbName, storeName, countOnly = false) => {
      if (!names.includes(dbName)) return countOnly ? 0 : [];
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open(dbName);
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
      try { return await new Promise((resolve, reject) => { const request = db.transaction(storeName).objectStore(storeName)[countOnly ? 'count' : 'getAll']();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
      finally { db.close(); }
    };
    const tracks = (await read('vt-music-library', 'tracks')).map(row => row.track).map(track => ({
      source: track.source, path: track.path, format: track.format, duration: track.duration, size: track.size,
      sampleRate: track.sampleRate, bitsPerSample: track.bitsPerSample }));
    return { tracks, storedAudio: await read('vt_music_audio_blobs_db', 'audio_files', true),
      coverRecords: await read('vt_music_covers_db', 'covers', true) };
  })()`);
  const sources = {}, formats = {}, rates = {};
  for (const item of records.tracks) {
    sources[item.source] = (sources[item.source] || 0) + 1;
    formats[item.format || 'unknown'] = (formats[item.format || 'unknown'] || 0) + 1;
    rates[item.sampleRate || 'unknown'] = (rates[item.sampleRate || 'unknown'] || 0) + 1;
  }
  const candidates = records.tracks.filter((item) => item.source === 'local' && item.path).slice(0, 2000);
  let available = 0;
  for (let at = 0; at < candidates.length; at += 16) {
    const checks = await Promise.all(candidates.slice(at, at + 16).map(async (item) => {
      try { return (await fs.promises.stat(item.path)).isFile(); } catch { return false; }
    }));
    available += checks.filter(Boolean).length;
  }
  fs.writeFileSync(path.join(output, 'dataset.json'), JSON.stringify({ tracks: records.tracks.length, sources, formats, rates,
    storedAudio: records.storedAudio, coverRecords: records.coverRecords, diskPathsChecked: candidates.length,
    availableDiskFiles: available, totalDurationHours: records.tracks.reduce((sum, item) => sum + (item.duration || 0), 0) / 3600,
    identitySha256: crypto.createHash('sha256').update(JSON.stringify(records.tracks)).digest('hex') }, null, 2));
}

async function sample() {
  if (sampling || !window || window.isDestroyed()) return;
  sampling = true;
  try {
    let control = {};
    try { control = JSON.parse(fs.readFileSync(path.join(output, 'control.json'), 'utf8')); } catch {}
    if (control.stop) { clearInterval(timer); saveSummary(); app.quit(); return; }
    const metrics = app.getAppMetrics();
    const frames = await inRenderer(`(() => {
      const p = globalThis.__vtProfile; if (!p) return {};
      const now = performance.now(), duration = now - p.start, frames = p.frames.splice(0), tasks = p.tasks.splice(0);
      p.start = now;
      frames.sort((a,b) => a-b);
      return { rafFps: document.hidden ? null : frames.length * 1000 / duration,
        frameIntervalP95Ms: frames.length ? frames[Math.floor((frames.length-1)*.95)] : null,
        longTasks: tasks.length, longTaskMs: tasks.reduce((a,b)=>a+b,0), visible: !document.hidden,
        viewport: {width: innerWidth, height: innerHeight, dpr: devicePixelRatio} };
    })()`);
    let heap = {};
    if (debuggerAttached) heap = await window.webContents.debugger.sendCommand('Runtime.getHeapUsage').catch(() => ({}));
    const cpu = metrics.reduce((sum, item) => sum + item.cpu.percentCPUUsage, 0);
    const row = { at: new Date().toISOString(), elapsedSeconds: (Date.now() - started) / 1000,
      phase: control.phase || 'startup', cpuCorePercent: cpu, cpuMachinePercent: cpu / os.cpus().length,
      workingSetMiB: metrics.reduce((sum, item) => sum + item.memory.workingSetSize, 0) / 1024,
      privateMiB: metrics.reduce((sum, item) => sum + (item.memory.privateBytes || 0), 0) / 1024,
      jsHeapMiB: Number.isFinite(heap.usedSize) ? heap.usedSize / 1024 ** 2 : null,
      ...frames, processCount: metrics.length, processes: metrics.map((item) => ({ pid: item.pid, type: item.type,
        cpu: item.cpu.percentCPUUsage, workingSetMiB: item.memory.workingSetSize / 1024,
        privateMiB: (item.memory.privateBytes || 0) / 1024 })) };
    samples.push(row);
    fs.appendFileSync(rawFile, JSON.stringify(row) + '\n');
    saveSummary();
  } catch (error) { fs.appendFileSync(path.join(output, 'errors.log'), String(error) + '\n'); }
  finally { sampling = false; }
}

app.on('browser-window-created', (_event, created) => {
  if (window) return;
  window = created;
  created.webContents.on('did-finish-load', async () => {
    try {
      await inRenderer(`(() => {
        if (globalThis.__vtProfile) return;
        const p = globalThis.__vtProfile = {start: performance.now(), frames: [], tasks: [], last: null};
        const tick = now => { if (!document.hidden && p.last !== null) p.frames.push(now-p.last); p.last = now; requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        document.addEventListener('visibilitychange', () => {p.last = null;});
        new PerformanceObserver(list => {for (const entry of list.getEntries()) p.tasks.push(entry.duration);}).observe({type:'longtask'});
      })()`);
      if (!debuggerAttached) { created.webContents.debugger.attach('1.3'); debuggerAttached = true; }
      const display = screen.getDisplayMatching(created.getBounds());
      fs.writeFileSync(path.join(output, 'display.json'), JSON.stringify({ bounds: created.getBounds(), workArea: display.workArea,
        scaleFactor: display.scaleFactor, displayFrequency: display.displayFrequency, gpu: app.getGPUFeatureStatus() }, null, 2));
      if (!timer) timer = setInterval(sample, 1000);
      setTimeout(() => dataset().catch((error) => fs.appendFileSync(path.join(output, 'errors.log'), String(error) + '\n')), 5000);
    } catch (error) { fs.appendFileSync(path.join(output, 'errors.log'), String(error) + '\n'); }
  });
});
app.on('will-quit', () => { clearInterval(timer); saveSummary(); });
require('../electron/main.cjs');
