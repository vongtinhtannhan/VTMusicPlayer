const path = require('node:path');
const { Worker } = require('node:worker_threads');

const appRoot = path.resolve(__dirname, '..');
// Use a physical bundle in packaged builds so worker startup and the ESM
// metadata dependencies do not depend on archive support inside the thread.
const workerEntry = path.basename(appRoot) === 'app.asar'
  ? path.join(appRoot + '.unpacked', 'dist', 'electron-metadata-worker.cjs')
  : path.join(__dirname, 'metadata-worker.cjs');
let worker;
let active;
const queue = [];

function dispose() {
  if (!worker) return;
  const old = worker;
  worker = undefined;
  void old.terminate();
}

function finish(result) {
  if (!active) return;
  const job = active;
  active = undefined;
  clearTimeout(job.timer);
  job.resolve(result);
  pump();
}

function pump() {
  if (active) return;
  active = queue.shift();
  if (!active) return;
  if (active.signal?.aborted) {
    finish(null);
    return;
  }
  try {
    if (!worker) {
      const instance = new Worker(workerEntry, {
        resourceLimits: { maxOldGenerationSizeMb: 128 },
      });
      worker = instance;
      instance.on('message', (result) => {
        if (worker === instance) finish(result);
      });
      instance.on('error', () => {
        if (worker === instance) {
          dispose();
          finish(null);
        }
      });
      instance.on('exit', () => {
        if (worker === instance) {
          worker = undefined;
          finish(null);
        }
      });
      instance.unref();
    }
    active.timer = setTimeout(() => {
      dispose();
      finish(null);
    }, 30_000);
    worker.postMessage({ filePath: active.filePath, loudnessOnly: active.loudnessOnly });
  } catch {
    dispose();
    finish(null);
  }
}

function parseAudioPath(filePath, { priority = false, signal, loudnessOnly = false } = {}) {
  if (queue.length >= 16 || signal?.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const job = { filePath, signal, loudnessOnly, resolve: (value) => {
      signal?.removeEventListener('abort', abort);
      resolve(value);
    } };
    const abort = () => {
      if (job === active) {
        dispose();
        finish(null);
      } else {
        const index = queue.indexOf(job);
        if (index >= 0) queue.splice(index, 1);
        job.resolve(null);
      }
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (priority) queue.unshift(job);
    else queue.push(job);
    pump();
  });
}

module.exports = { parseAudioPath };
