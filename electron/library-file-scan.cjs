const fs = require('node:fs/promises');
const path = require('node:path');

const audioExtensions = new Set(['.mp3', '.flac', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wma', '.alac', '.aiff', '.aif', '.ape', '.mp4', '.webm']);

function samePath(first, second) {
  return path.relative(first, second) === '';
}

async function originalStat(file) {
  const stat = await fs.lstat(file);
  if (stat.isSymbolicLink() || !samePath(file, await fs.realpath(file))) {
    throw new Error('The path points to a different file.');
  }
  return stat;
}

async function inspectMusicEntries(folder, entries) {
  const candidates = entries.flatMap((entry) => {
    if (!entry.isFile()) return [];
    const extension = path.extname(entry.name).toLowerCase();
    const isAudio = audioExtensions.has(extension);
    const isLyric = extension === '.lrc' || extension === '.txt';
    return isAudio || isLyric
      ? [{ path: path.join(folder, entry.name), name: entry.name, isAudio, isLyric }]
      : [];
  });
  const files = [];
  const errors = [];
  // Bound filesystem concurrency, particularly on external disks and NAS.
  for (let i = 0; i < candidates.length; i += 16) {
    const batch = await Promise.all(candidates.slice(i, i + 16).map(async (entry) => {
      try {
        const stat = await fs.lstat(entry.path);
        if (!stat.isFile()) throw new Error('The file changed during the scan.');
        if (entry.isLyric && stat.size > 1_000_000) return null;
        return { ...entry, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
      } catch {
        return entry.path;
      }
    }));
    for (const item of batch) {
      if (typeof item === 'string') errors.push(item);
      else if (item) files.push(item);
    }
  }
  return { files, errors };
}

/**
 * Walk `root` and its sub-folders (not following links: `entry.isDirectory()` is false for a
 * junction or symlink), reading up to `concurrency` directories at a time. Slow disks and NAS
 * shares spend most of a scan waiting on each `readdir`, so overlapping them is much faster.
 * Files come back sorted by path, so the result does not depend on timing.
 */
async function walkMusicFolder(root, { concurrency = 6 } = {}) {
  const files = [];
  const errors = [];
  const queue = [root];
  let active = 0;
  await new Promise((resolve) => {
    const pump = () => {
      while (active < concurrency && queue.length) {
        const dir = queue.shift();
        active++;
        void (async () => {
          try {
            const entries = await fs.readdir(dir, { withFileTypes: true });
            const inspected = await inspectMusicEntries(dir, entries);
            files.push(...inspected.files);
            errors.push(...inspected.errors);
            for (const entry of entries) {
              if (entry.isDirectory()) queue.push(path.join(dir, entry.name));
            }
          } catch (err) {
            errors.push(dir);
            console.warn('[Folder Scan] Lỗi đọc thư mục:', dir, err);
          } finally {
            active--;
            if (!active && !queue.length) resolve();
            else pump();
          }
        })();
      }
    };
    pump();
  });
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  errors.sort();
  return { files, errors };
}

async function scanLibraryFiles(knownPaths) {
  const files = [];
  const errors = new Set();
  const missingPaths = [];
  const folders = new Map();

  for (const file of knownPaths) {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !audioExtensions.has(path.extname(file).toLowerCase())) continue;
    const folder = path.dirname(file);
    const key = process.platform === 'win32' ? folder.toLowerCase() : folder;
    if (!folders.has(key)) folders.set(key, { folder, known: new Set() });
    folders.get(key).known.add(file);
  }

  for (const { folder, known } of folders.values()) {
    let entries;
    try {
      if (!(await originalStat(folder)).isDirectory()) throw new Error('The path is not a directory.');
      entries = await fs.readdir(folder, { withFileTypes: true });
    } catch {
      errors.add(folder);
      continue;
    }

    const names = new Set(entries.map((entry) => process.platform === 'win32' ? entry.name.toLowerCase() : entry.name));
    const inspected = await inspectMusicEntries(folder, entries);
    const music = inspected.files.filter((item) => item.isAudio);
    const lyrics = inspected.files.filter((item) => item.isLyric);
    let complete = inspected.errors.length === 0;
    for (const error of inspected.errors) errors.add(error);
    // The parent is inferred from imported files. Only scan this directory.
    // Recursive scans remain limited to folders explicitly registered in the app.
    const musicNames = new Set(music.map((item) => path.parse(item.name).name.toLowerCase()));
    files.push(...music, ...lyrics.filter((item) => musicNames.has(path.parse(item.name).name.toLowerCase())));

    const missing = [];
    for (const file of known) {
      if (!complete) break;
      const name = path.basename(file);
      if (names.has(process.platform === 'win32' ? name.toLowerCase() : name)) continue;
      try {
        await fs.lstat(file);
      } catch (error) {
        if (error.code === 'ENOENT') missing.push(file);
        else {
          complete = false;
          errors.add(file);
        }
      }
    }
    if (complete && missing.length) {
      if ((await originalStat(folder).catch(() => null))?.isDirectory()) missingPaths.push(...missing);
      else errors.add(folder);
    }
  }
  return { folderPaths: [], files, errors: [...errors], missingPaths };
}

async function readScannedLibraryFile(entry) {
  const stat = await originalStat(entry.path);
  if (!stat.isFile() || (entry.isLyric && stat.size > 1_000_000)) return null;
  const data = await fs.readFile(entry.path);
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

module.exports = { inspectMusicEntries, walkMusicFolder, scanLibraryFiles, readScannedLibraryFile };
