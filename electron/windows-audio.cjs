const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { app } = require('electron');
const path = require('node:path');

let helper;
let request;
const listeners = new Set();

/** Called when Windows reports an endpoint, default-device or format change. Returns an unsubscribe. */
function onWindowsAudioChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function stopWindowsAudio() {
  const processToStop = helper;
  helper = null;
  processToStop?.kill();
  request?.finish(null);
}

function startHelper() {
  const executable = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'electron', 'native', 'AudioEndpoints.exe')
    : path.join(__dirname, 'native', 'AudioEndpoints.exe');
  const child = spawn(executable, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  helper = child;
  const stop = () => { if (helper === child) stopWindowsAudio(); };
  child.on('error', stop);
  child.on('exit', stop);
  child.stdin.on('error', stop);
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (helper !== child) return;
    try {
      const data = JSON.parse(line);
      if (data.event === 'changed') {
        for (const listener of listeners) listener();
        return;
      }
      request?.finish(Array.isArray(data.endpoints) ? data : null);
    } catch {
      stop();
    }
  });
}

function readWindowsAudio(extraPid) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  if (request) return request.promise;
  if (!helper) startHelper();
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  const timer = setTimeout(stopWindowsAudio, 3500);
  request = {
    promise,
    finish: (data) => {
      clearTimeout(timer);
      request = null;
      resolve(data);
    },
  };
  const pids = app.getAppMetrics().map(({ pid }) => pid);
  if (extraPid) pids.push(extraPid);
  helper.stdin.write(JSON.stringify(pids) + '\n');
  return promise;
}

module.exports = { readWindowsAudio, stopWindowsAudio, onWindowsAudioChange };
