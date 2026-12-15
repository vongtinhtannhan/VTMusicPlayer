const path = require('node:path');

const INT_FORMAT_BITS = { u8: 8, s16: 16, s24: 24, s32: 32, s64: 64 };

/** Whether an mpv sample format holds every value of a source with `bits` bits; null if unknown. */
function formatCarries(format, bits, sourceIsFloat) {
  const name = String(format || '').replace(/p$/, '');
  if (name === 'double') return true;
  // A float32 mantissa holds 24 bits exactly.
  if (name === 'float') return sourceIsFloat ? bits <= 32 : bits <= 24;
  const width = INT_FORMAT_BITS[name];
  return width ? !sourceIsFloat && width >= bits : null;
}

/** Bit depth implied by an mpv sample format name (what the decoder produced); null if unknown. */
function formatDepth(format) {
  const name = String(format || '').replace(/p$/, '');
  if (name === 'float') return { bits: 32, float: true };
  if (name === 'double') return { bits: 64, float: true };
  return INT_FORMAT_BITS[name] ? { bits: INT_FORMAT_BITS[name], float: false } : null;
}

/** Lossless containers WASAPI Exclusive is offered for. */
const EXCLUSIVE_EXTENSIONS = ['.flac', '.wav', '.aiff', '.aif', '.ape', '.m4a', '.alac'];

/** Whether the first 12 bytes of a file match the container its extension claims. */
function isSupportedHeader(bytes, extension) {
  const four = bytes.toString('ascii', 0, 4);
  switch (extension) {
    case '.flac': return four === 'fLaC';
    case '.wav': return ['RIFF', 'RF64', 'BW64'].includes(four) && bytes.toString('ascii', 8, 12) === 'WAVE';
    case '.aiff':
    case '.aif': return four === 'FORM' && ['AIFF', 'AIFC'].includes(bytes.toString('ascii', 8, 12));
    case '.ape': return four === 'MAC ';
    case '.m4a':
    case '.alac': return bytes.toString('ascii', 4, 8) === 'ftyp';
    default: return false;
  }
}

/** Likely mpv.exe locations on Windows (PATH, Scoop, Chocolatey, WinGet, Program Files). */
function mpvCandidates(env = process.env) {
  const list = [];
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter)) {
    if (dir.trim()) list.push(path.join(dir.trim().replace(/^"|"$/g, ''), 'mpv.exe'));
  }
  const home = env.USERPROFILE;
  const scoop = env.SCOOP || (home && path.join(home, 'scoop'));
  if (scoop) list.push(path.join(scoop, 'apps', 'mpv', 'current', 'mpv.exe'), path.join(scoop, 'shims', 'mpv.exe'));
  if (env.ChocolateyInstall) list.push(path.join(env.ChocolateyInstall, 'bin', 'mpv.exe'));
  if (env.LOCALAPPDATA) list.push(path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'mpv.exe'));
  for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')]) {
    if (root) list.push(path.join(root, 'mpv', 'mpv.exe'), path.join(root, 'mpv.net', 'mpv.exe'));
  }
  return [...new Set(list)];
}

module.exports = { formatDepth, formatCarries, mpvCandidates, EXCLUSIVE_EXTENSIONS, isSupportedHeader };
