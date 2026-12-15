const { app, BrowserWindow, ipcMain, shell, globalShortcut, Tray, Menu, nativeImage, dialog, safeStorage, protocol, net, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');

// vtmedia://track/<encoded absolute path> streams library audio straight from
// disk (with HTTP Range support) instead of copying every file into IndexedDB.
protocol.registerSchemesAsPrivileged([{
  scheme: 'vtmedia',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
}]);
const crypto = require('node:crypto');
const http = require('node:http');
const os = require('node:os');
const { DiscordRPC } = require('./discordRpc.cjs');
const { createWebRemote } = require('./web-remote.cjs');
const windowsAudio = require('./windows-audio.cjs');
const exclusiveAudio = require('./exclusive-audio.cjs');
const { walkMusicFolder, scanLibraryFiles, readScannedLibraryFile } = require('./library-file-scan.cjs');
const { parseAudioPath } = require('./metadata-jobs.cjs');

// Ensure Single Instance of VT Music Player Pro
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
      // Force bring to front on Windows
      mainWindow.setAlwaysOnTop(true);
      mainWindow.setAlwaysOnTop(false);
      mainWindow.flashFrame(true);
    }
  });
}

let mainWindow = null;
let lyricWindow = null;
let lastDesktopLyricData = null;
let prevBounds = null;
let prevMaximized = false;
// Closing the window while a track is loaded hands over to the mini player (when enabled).
let miniOnClose = true;
let isMiniWindow = false;
const MINI_SIZE = { width: 350, height: 105 };
const MINI_MARGIN = 24;
const IDLE_TITLE = 'Chưa phát bài nào';
const miniPositionFile = () => path.join(app.getPath('userData'), 'mini-player.json');
let miniSaveTimer = null;

function readMiniPosition() {
  try {
    const { x, y } = JSON.parse(fs.readFileSync(miniPositionFile(), 'utf8'));
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  } catch {
    return null;
  }
}

function saveMiniPositionSoon() {
  clearTimeout(miniSaveTimer);
  miniSaveTimer = setTimeout(() => {
    if (!isMiniWindow || !mainWindow || mainWindow.isDestroyed()) return;
    const { x, y } = mainWindow.getBounds();
    try {
      fs.writeFileSync(miniPositionFile(), JSON.stringify({ x, y }));
    } catch (error) {
      console.warn('[Mini Player] Không lưu được vị trí:', error);
    }
  }, 400);
}

/** The remembered spot if it is still on a screen, otherwise the bottom-right of the work area. */
function miniPlacement(reference) {
  const saved = readMiniPosition();
  const fits = (area, x, y) =>
    x + 60 > area.x && x < area.x + area.width - 60 && y + 40 > area.y && y < area.y + area.height - 40;
  if (saved && screen.getAllDisplays().some((d) => fits(d.workArea, saved.x, saved.y))) return saved;
  const { workArea } = screen.getDisplayMatching(reference);
  return {
    x: workArea.x + workArea.width - MINI_SIZE.width - MINI_MARGIN,
    y: workArea.y + workArea.height - MINI_SIZE.height - MINI_MARGIN,
  };
}
const MINI_SNAP_DISTANCE = 28;

/** When the mini player is dropped near a screen edge or the taskbar, pull it flush against it. */
function snapMiniToEdges() {
  if (!isMiniWindow || !mainWindow || mainWindow.isDestroyed()) return;
  const bounds = mainWindow.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const area = display.workArea; // already excludes the taskbar
  const full = display.bounds;
  const nearest = (value, targets) => {
    let best = value;
    let bestDistance = MINI_SNAP_DISTANCE + 1;
    for (const target of targets) {
      const distance = Math.abs(value - target);
      if (distance < bestDistance) {
        best = target;
        bestDistance = distance;
      }
    }
    return bestDistance <= MINI_SNAP_DISTANCE ? best : value;
  };
  const x = nearest(bounds.x, [
    area.x, area.x + area.width - bounds.width, full.x, full.x + full.width - bounds.width,
  ]);
  const y = nearest(bounds.y, [
    area.y, area.y + area.height - bounds.height, full.y, full.y + full.height - bounds.height,
  ]);
  if (x !== bounds.x || y !== bounds.y) mainWindow.setPosition(x, y, true);
}

function leaveFullScreen(win) {
  return new Promise((resolve) => {
    if (!win.isFullScreen()) return resolve();
    const timer = setTimeout(resolve, 1500);
    win.once('leave-full-screen', () => {
      clearTimeout(timer);
      resolve();
    });
    win.setFullScreen(false);
  });
}

let tray = null;
const discordRpc = new DiscordRPC();

// Track state for Web Remote & Tray
let currentPlaybackState = {
  title: 'Chưa phát bài nào',
  artist: 'VT Music Player Pro',
  coverUrl: '',
  isPlaying: false,
  currentTime: 0,
  duration: 0,
  volume: 0.8,
};
const authorizedMusicRoots = new Set();
const authorizedMusicFiles = new Set();
let credentialWriteQueue = Promise.resolve();

function isTrustedRenderer(event) {
  const rawUrl = event?.senderFrame?.url || event?.sender?.getURL?.();
  if (!rawUrl) return false;

  try {
    const url = new URL(rawUrl);
    if (!app.isPackaged && ['localhost', '127.0.0.1'].includes(url.hostname) && url.port === '5173') {
      return true;
    }
    if (url.protocol !== 'file:') return false;
    return path.resolve(require('node:url').fileURLToPath(url)) === path.resolve(app.getAppPath(), 'dist', 'index.html');
  } catch {
    return false;
  }
}

function normalizeFsPath(filePath) {
  return path.resolve(filePath).toLowerCase();
}

function isAuthorizedPath(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return false;
  const target = path.resolve(filePath);
  if (authorizedMusicFiles.has(normalizeFsPath(target))) return true;

  for (const root of authorizedMusicRoots) {
    const relative = path.relative(root, target);
    if (relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
      return true;
    }
  }
  return false;
}

function sanitizePlaybackState(state) {
  const coverUrl = state.coverUrl === undefined ? currentPlaybackState.coverUrl
    : typeof state.coverUrl === 'string' && state.coverUrl.length <= 512_000 &&
      /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(state.coverUrl)
      ? state.coverUrl : '';
  const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

  return {
    title: typeof state.title === 'string' ? state.title.slice(0, 300) : 'VT Music Player Pro',
    artist: typeof state.artist === 'string' ? state.artist.slice(0, 300) : '',
    coverUrl,
    isPlaying: Boolean(state.isPlaying),
    currentTime: Math.max(0, finite(state.currentTime)),
    duration: Math.max(0, finite(state.duration)),
    volume: Math.max(0, Math.min(1, finite(state.volume, 0.8))),
  };
}

const VIRTUAL_ADAPTER = /vethernet|virtual|vmware|vbox|virtualbox|hyper-v|wsl|docker|loopback|tailscale|zerotier|hamachi|radmin|vpn|tap|tun|bluetooth/i;

function isPrivateIPv4(address) {
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

// Pick the LAN address a phone on the same Wi-Fi can reach, preferring
// physical adapters over VPN / Hyper-V / WSL / Docker ones.
function getLocalIpAddress() {
  const candidates = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const iface of entries || []) {
      const family = typeof iface.family === 'string' ? iface.family : `IPv${iface.family}`;
      if (family !== 'IPv4' || iface.internal || iface.address.startsWith('169.254.')) continue;
      let score = 0;
      if (!VIRTUAL_ADAPTER.test(name)) score += 2;
      if (isPrivateIPv4(iface.address)) score += 1;
      if (/wi-?fi|wlan|wireless|ethernet|eth|en\d/i.test(name) && !VIRTUAL_ADAPTER.test(name)) score += 1;
      candidates.push({ address: iface.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address || 'localhost';
}

// The remote runs as long as the user keeps it switched on, not while a dialog is open.
const webRemote = createWebRemote({
  userDataDir: app.getPath('userData'),
  htmlPath: path.join(__dirname, 'remote-page.html'),
  getLocalIp: getLocalIpAddress,
  getState: () => currentPlaybackState,
  sendToApp: (channel, ...args) => mainWindow?.webContents.send(channel, ...args),
});
webRemote.load();

function stopRemoteServer() {
  webRemote.stop();
}

function broadcastRemoteState(state) {
  currentPlaybackState = sanitizePlaybackState(state);
  webRemote.broadcast(currentPlaybackState);
}

// System Tray setup
function setupTray() {
  if (tray) return;

  const iconDist = path.join(__dirname, '../dist/favicon.ico');
  const iconBuild = path.join(__dirname, '../build/icon.ico');
  const resolvedIcon = fs.existsSync(iconDist) ? iconDist : (fs.existsSync(iconBuild) ? iconBuild : undefined);
  if (!resolvedIcon) return;

  try {
    tray = new Tray(resolvedIcon);
    tray.setToolTip('VT Music Player Pro');
    updateTrayMenu();

    tray.on('double-click', () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (err) {
    console.warn('Tray init error:', err);
  }
}

function updateTrayMenu() {
  if (!tray) return;

  const contextMenu = Menu.buildFromTemplate([
    {
      label: currentPlaybackState.title
        ? `🎵 ${currentPlaybackState.artist} - ${currentPlaybackState.title}`
        : 'VT Music Player Pro',
      enabled: false,
    },
    { type: 'separator' },
    {
      label: currentPlaybackState.isPlaying ? 'Tạm dừng (Pause)' : 'Phát tiếp (Play)',
      click: () => mainWindow?.webContents.send('global-shortcut', 'play-pause'),
    },
    {
      label: 'Bài tiếp theo (Next)',
      click: () => mainWindow?.webContents.send('global-shortcut', 'next'),
    },
    {
      label: 'Bài trước đó (Previous)',
      click: () => mainWindow?.webContents.send('global-shortcut', 'prev'),
    },
    { type: 'separator' },
    {
      label: 'Chế độ Mini Player',
      click: () => {
        mainWindow?.show();
        mainWindow?.webContents.send('global-shortcut', 'next-mini');
      },
    },
    {
      label: 'Khung lời bài hát để bàn (Desktop Lyric)',
      click: () => createLyricWindow(),
    },
    { type: 'separator' },
    {
      label: 'Hiện cửa sổ chính',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: 'Thoát ứng dụng (Quit)',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
  tray.setToolTip(`${currentPlaybackState.artist} - ${currentPlaybackState.title}`);
}

function requestSaveBeforeClose(window) {
  const contents = window.webContents;
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    const finish = (saved) => {
      clearTimeout(timer);
      ipcMain.removeListener('quit-save-result', receive);
      resolve(saved);
    };
    const receive = (event, replyId, saved) => {
      if (event.sender === contents && event.senderFrame === contents.mainFrame && replyId === id) {
        finish(saved === true);
      }
    };
    const timer = setTimeout(() => finish(false), 6000);
    ipcMain.on('quit-save-result', receive);
    try { contents.send('prepare-quit', id); } catch { finish(false); }
  });
}

function createWindow() {
  const iconDist = path.join(__dirname, '../dist/favicon.ico');
  const iconBuild = path.join(__dirname, '../build/icon.ico');
  const resolvedIcon = fs.existsSync(iconDist) ? iconDist : (fs.existsSync(iconBuild) ? iconBuild : undefined);

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#09090b', // zinc-950
    title: 'VT Music Player Pro',
    icon: resolvedIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
    },
    show: false,
  });

  // Enable F12 / Ctrl+Shift+I for developer tools in case of troubleshooting
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
    }
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedRenderer({ senderFrame: { url: targetUrl } })) event.preventDefault();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http:') || url.startsWith('https:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('moved', () => {
    snapMiniToEdges();
    saveMiniPositionSoon();
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  const isDev = process.env.NODE_ENV === 'development' || (!app.isPackaged && process.env.NODE_ENV !== 'production');
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Minimize to Tray on Close button
  const window = mainWindow;
  let savingBeforeClose = false;
  let canClose = false;
  window.on('close', (event) => {
    if (canClose) return;
    // Playing a track: keep the music on screen as the mini player instead of hiding or quitting.
    if (!app.isQuitting && miniOnClose && !isMiniWindow && currentPlaybackState.title !== IDLE_TITLE &&
        currentPlaybackState.isPlaying) {
      event.preventDefault();
      window.webContents.send('enter-mini-player');
      return false;
    }
    // Hide only when a tray icon exists; otherwise the app would be left
    // running with no window and no way to quit it.
    if (!app.isQuitting && tray && !tray.isDestroyed()) {
      event.preventDefault();
      mainWindow.hide();
      return false;
    }
    event.preventDefault();
    if (savingBeforeClose) return;
    savingBeforeClose = true;
    void (async () => {
      if (!await requestSaveBeforeClose(window)) {
        if (window.isDestroyed()) return;
        const { response } = await dialog.showMessageBox(window, {
          type: 'warning',
          message: 'Không thể xác nhận đã lưu thư viện.',
          buttons: ['Quay lại', 'Thoát ngay'],
          defaultId: 0,
          cancelId: 0,
        });
        if (response !== 1) {
          app.isQuitting = false;
          window.show();
          return;
        }
      }
      if (!window.isDestroyed()) {
        canClose = true;
        window.close();
      }
    })().catch(console.warn).finally(() => { savingBeforeClose = false; });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (lyricWindow && !lyricWindow.isDestroyed()) {
      lyricWindow.close();
    }
  });
}

// Dedicated Desktop Floating Lyric Window
function createLyricWindow() {
  if (lyricWindow && !lyricWindow.isDestroyed()) {
    lyricWindow.show();
    lyricWindow.focus();
    return;
  }

  const iconDist = path.join(__dirname, '../dist/favicon.ico');
  const iconBuild = path.join(__dirname, '../build/icon.ico');
  const resolvedIcon = fs.existsSync(iconDist) ? iconDist : (fs.existsSync(iconBuild) ? iconBuild : undefined);

  lastDesktopLyricData = null;
  lyricWindow = new BrowserWindow({
    width: 820,
    height: 165,
    minWidth: 420,
    minHeight: 120,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    resizable: true,
    backgroundColor: '#00000000',
    title: 'VT Lyric Bar',
    icon: resolvedIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
    },
  });
  lyricWindow.on('page-title-updated', (event) => event.preventDefault());

  lyricWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isTrustedRenderer({ senderFrame: { url: targetUrl } })) event.preventDefault();
  });

  const isDev = process.env.NODE_ENV === 'development' || (!app.isPackaged && process.env.NODE_ENV !== 'production');
  if (isDev) {
    lyricWindow.loadURL('http://localhost:5173#desktop-lyric');
  } else {
    lyricWindow.loadFile(path.join(__dirname, '../dist/index.html'), { hash: 'desktop-lyric' });
  }

  lyricWindow.on('closed', () => {
    lyricWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('desktop-lyric-status', false);
    }
  });

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('desktop-lyric-status', true);
  }
}

// Mini Player Mode: Shrink or Expand Window (Ultra-compact & Always on Top)
ipcMain.handle('set-mini-player', async (event, isMini) => {
  if (!isTrustedRenderer(event) || typeof isMini !== 'boolean') return false;
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const win = mainWindow;

  if (isMini) {
    if (!isMiniWindow) {
      const covering = win.isMaximized() || win.isFullScreen() || win.isMinimized();
      prevBounds = covering ? win.getNormalBounds() : win.getBounds();
      prevMaximized = win.isMaximized();
    }
    if (win.isMinimized()) win.restore();
    // Full screen and maximized windows ignore setBounds, so leave both first.
    await leaveFullScreen(win);
    if (win.isMaximized()) win.unmaximize();
    win.setFullScreenable(false);
    win.setMaximizable(false);
    win.setMinimumSize(320, 95);
    const spot = miniPlacement(prevBounds ?? win.getBounds());
    win.setBounds({ ...spot, ...MINI_SIZE }, false);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.show();
    isMiniWindow = true;
    snapMiniToEdges();
  } else {
    isMiniWindow = false;
    win.setAlwaysOnTop(false);
    win.setFullScreenable(true);
    win.setMaximizable(true);
    win.setMinimumSize(960, 640);
    if (prevBounds) {
      win.setBounds(prevBounds, false);
    } else {
      win.setSize(1280, 820, false);
      win.center();
    }
    if (prevMaximized) win.maximize();
  }
  return isMini;
});

ipcMain.handle('set-mini-on-close', (event, enabled) => {
  if (!isTrustedRenderer(event) || typeof enabled !== 'boolean') return false;
  miniOnClose = enabled;
  return enabled;
});

// Set Always On Top (pin)
ipcMain.handle('set-always-on-top', (event, isPinned) => {
  if (!isTrustedRenderer(event) || typeof isPinned !== 'boolean') return false;
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (!targetWin || targetWin.isDestroyed()) return false;
  targetWin.setAlwaysOnTop(Boolean(isPinned), 'screen-saver');
  return targetWin.isAlwaysOnTop();
});

// Get Always On Top status
ipcMain.handle('is-always-on-top', (event) => {
  if (!isTrustedRenderer(event)) return false;
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (!targetWin || targetWin.isDestroyed()) return false;
  return targetWin.isAlwaysOnTop();
});

const musicFoldersPath = () => path.join(app.getPath('userData'), 'music-folders.json');
let musicFolderWrites = Promise.resolve();
// Every vtmedia:// range request checks the folder list, so it is kept in memory. Only this
// process writes the file (writeMusicFolders), which refreshes the copy.
let musicFoldersCache = null;

async function readMusicFolders() {
  if (musicFoldersCache) return musicFoldersCache.slice();
  try {
    const folders = JSON.parse(await fs.promises.readFile(musicFoldersPath(), 'utf8'));
    if (!Array.isArray(folders) || !folders.every((folder) => typeof folder === 'string' && path.isAbsolute(folder))) {
      throw new Error('Danh sách thư mục nhạc không hợp lệ.');
    }
    musicFoldersCache = folders;
    return folders.slice();
  } catch (err) {
    if (err.code === 'ENOENT') {
      musicFoldersCache = [];
      return [];
    }
    throw err;
  }
}

function pathWithinFolder(folder, target) {
  const relative = path.relative(folder, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function writeMusicFolders(change) {
  const write = musicFolderWrites.then(async () => {
    const current = await readMusicFolders();
    const folders = change(current);
    const file = musicFoldersPath();
    await fs.promises.writeFile(`${file}.tmp`, JSON.stringify(folders), 'utf8');
    await fs.promises.rename(`${file}.tmp`, file);
    musicFoldersCache = folders.slice();
    resolvedAudioCache.clear();
    return folders;
  });
  musicFolderWrites = write.catch(() => undefined);
  return write;
}

async function scanMusicFolders(folderPaths, knownPaths = []) {
  const files = new Map();
  const errors = [];

  async function walk(dir) {
    const scanned = await walkMusicFolder(dir);
    for (const file of scanned.files) files.set(normalizeFsPath(file.path), file);
    errors.push(...scanned.errors);
  }

  for (const dirPath of folderPaths) {
    try {
      const actual = await fs.promises.realpath(dirPath);
      if (path.relative(dirPath, actual) !== '' || !(await fs.promises.stat(actual)).isDirectory()) {
        errors.push(dirPath);
        continue;
      }
      authorizedMusicRoots.add(actual);
    } catch (err) {
      console.warn('[Folder Scan] Không thể cấp quyền cho thư mục:', dirPath, err);
      errors.push(dirPath);
      continue;
    }
    await walk(dirPath);
  }

  const missingPaths = [];
  if (errors.length === 0 && knownPaths.length > 0) {
    // Confirm absence on disk. A file omitted from the listing can still exist,
    // for example under a junction that the directory walk deliberately skips.
    const directories = new Map();
    async function checkMissing(root, filePath) {
      const parts = path.relative(root, filePath).split(path.sep);
      let current = root;
      for (const [index, part] of parts.entries()) {
        current = path.join(current, part);
        const isParent = index < parts.length - 1;
        try {
          if (!isParent) {
            await fs.promises.lstat(current);
            return false;
          }
          if (!directories.has(current)) directories.set(current, fs.promises.lstat(current));
          if (!(await directories.get(current)).isDirectory()) return false;
        } catch (err) {
          if (err.code === 'ENOENT') return true;
          errors.push(current);
          return false;
        }
      }
      return false;
    }

    for (const filePath of new Set(knownPaths)) {
      if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || files.has(normalizeFsPath(filePath))) continue;
      const root = folderPaths.find((folder) => path.relative(folder, filePath) && pathWithinFolder(folder, filePath));
      if (root && await checkMissing(root, filePath)) missingPaths.push(filePath);
    }
    // A removed drive can also produce ENOENT. Only return deletions if the
    // scan roots are still reachable after checking individual paths.
    for (const root of folderPaths) {
      const stat = await fs.promises.lstat(root).catch(() => null);
      if (!stat?.isDirectory()) errors.push(root);
    }
  }

  return { folderPaths, files: [...files.values()], errors, missingPaths: errors.length ? [] : missingPaths };
}

// ---- Kugou lyrics (fallback source) ----
// Kugou does not allow browser (CORS) requests, so its two fixed endpoints are called from
// here. Only the title, artist and length go out; this is not a general-purpose proxy.
const KUGOU_LENGTH_SLACK_MS = 3000;
const KUGOU_MAX_BYTES = 512 * 1024;

async function kugouJson(url) {
  const response = await net.fetch(url.toString(), { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const text = await response.text();
  if (text.length > KUGOU_MAX_BYTES) return null;
  return JSON.parse(text);
}

ipcMain.handle('lyrics-kugou', async (event, query) => {
  if (!isTrustedRenderer(event)) return null;
  const title = typeof query?.title === 'string' ? query.title.trim().slice(0, 300) : '';
  const artist = typeof query?.artist === 'string' ? query.artist.trim().slice(0, 300) : '';
  const durationMs = Number.isFinite(query?.durationMs) ? Math.max(0, Math.round(query.durationMs)) : 0;
  if (!title) return null;
  try {
    const search = new URL('https://lyrics.kugou.com/search');
    search.search = new URLSearchParams({
      ver: '1', man: 'yes', client: 'pc', keyword: artist ? `${artist} - ${title}` : title, duration: String(durationMs),
    }).toString();
    const found = await kugouJson(search);
    const candidates = Array.isArray(found?.candidates) ? found.candidates : [];
    const pick = candidates
      .filter((c) => typeof c?.id === 'string' && typeof c?.accesskey === 'string')
      .filter((c) => !durationMs || Math.abs(Number(c.duration) - durationMs) <= KUGOU_LENGTH_SLACK_MS)
      .sort((a, b) => Math.abs(Number(a.duration) - durationMs) - Math.abs(Number(b.duration) - durationMs))[0];
    if (!pick) return null;
    const download = new URL('https://lyrics.kugou.com/download');
    download.search = new URLSearchParams({
      fmt: 'lrc', charset: 'utf8', client: 'pc', ver: '1', id: pick.id, accesskey: pick.accesskey,
    }).toString();
    const lyrics = await kugouJson(download);
    if (typeof lyrics?.content !== 'string' || !lyrics.content) return null;
    return Buffer.from(lyrics.content.trim(), 'base64').toString('utf8').slice(0, KUGOU_MAX_BYTES);
  } catch {
    return null;
  }
});

// ---- Deezer track search (tag editor "find info online") ----
// Deezer's public API sends no CORS headers, so the search runs here. Only the typed title and
// artist go out, to one fixed endpoint; the reply is cut down to the fields the editor uses.
ipcMain.handle('metadata-deezer', async (event, query) => {
  if (!isTrustedRenderer(event)) return [];
  const q = typeof query === 'string' ? query.trim().slice(0, 300) : '';
  if (!q) return [];
  try {
    const url = new URL('https://api.deezer.com/search');
    url.search = new URLSearchParams({ q, limit: '8' }).toString();
    const response = await net.fetch(url.toString(), { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return [];
    const text = await response.text();
    if (text.length > 1024 * 1024) return [];
    const data = JSON.parse(text)?.data;
    if (!Array.isArray(data)) return [];
    const str = (value) => (typeof value === 'string' ? value.slice(0, 500) : '');
    return data.slice(0, 8).map((item) => ({
      id: Number(item?.id) || 0,
      title: str(item?.title),
      artist: str(item?.artist?.name),
      album: str(item?.album?.title),
      duration: Number(item?.duration) || 0,
      cover: /^https:\/\/[^/]*dzcdn\.net\//.test(item?.album?.cover_xl || '') ? item.album.cover_xl : '',
    }));
  } catch {
    return [];
  }
});

ipcMain.handle('select-music-folder', async (event, defaultPath) => {
  if (!isTrustedRenderer(event) || !mainWindow || mainWindow.isDestroyed()) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Chọn thư mục nhạc (Tự động quét tất cả thư mục con)',
    defaultPath: typeof defaultPath === 'string' && path.isAbsolute(defaultPath) ? defaultPath : undefined,
    properties: ['openDirectory', 'multiSelections'],
  });
  if (result.canceled || !result.filePaths.length) return null;

  const folderPaths = await Promise.all(result.filePaths.map((folder) => fs.promises.realpath(folder)));
  await writeMusicFolders((current) => {
    let folders = current;
    for (const folder of folderPaths) {
      if (folders.some((root) => pathWithinFolder(root, folder))) continue;
      folders = [...folders.filter((root) => !pathWithinFolder(folder, root)), folder];
    }
    return folders;
  });
  return scanMusicFolders(folderPaths);
});

ipcMain.handle('list-music-folders', async (event) => {
  if (!isTrustedRenderer(event)) return [];
  await musicFolderWrites;
  return readMusicFolders();
});

ipcMain.handle('rescan-music-folder', async (event, folder, knownPaths) => {
  if (!isTrustedRenderer(event) || typeof folder !== 'string') return null;
  await musicFolderWrites;
  if (!(await readMusicFolders()).includes(folder)) return null;
  return scanMusicFolders([folder], Array.isArray(knownPaths) ? knownPaths : []);
});

let libraryFileScan;
const FILE_SCAN_IDLE_MS = 10 * 60_000;

function isLibraryRenderer(event) {
  return event.sender === mainWindow?.webContents &&
    event.senderFrame === event.sender.mainFrame && isTrustedRenderer(event);
}

async function persistedLocalPaths(contents) {
  // Derive existing music directories from saved records. The renderer
  // cannot supply a new scan root through this IPC.
  return contents.executeJavaScriptInIsolatedWorld(1004, [{ code: `
    (async () => {
      const indexed = await new Promise((resolve, reject) => {
        const open = indexedDB.open('vt-music-library');
        open.onupgradeneeded = () => open.transaction.abort();
        open.onerror = () => open.error?.name === 'AbortError' ? resolve(null) : reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction(['tracks', 'settings']);
            const marker = tx.objectStore('settings').count('track-order');
            marker.onerror = () => reject(marker.error);
            marker.onsuccess = () => {
              if (!marker.result) { resolve(null); return; }
              const paths = [];
              const keys = tx.objectStore('tracks').index('localPath').openKeyCursor(null, 'nextunique');
              keys.onerror = () => reject(keys.error);
              keys.onsuccess = () => {
                const cursor = keys.result;
                if (!cursor) { resolve(paths); return; }
                paths.push(cursor.key);
                cursor.continue();
              };
            };
            tx.oncomplete = tx.onabort = () => db.close();
          } catch (error) { db.close(); reject(error); }
        };
      });
      if (indexed !== null) return indexed;
      return new Promise((resolve, reject) => {
      const open = indexedDB.open('keyval-store');
      open.onupgradeneeded = () => open.transaction.abort();
      open.onerror = () => {
        if (open.error?.name === 'AbortError') resolve([]);
        else reject(open.error);
      };
      open.onsuccess = () => {
        const db = open.result;
        try {
          const request = db.transaction('keyval').objectStore('keyval').get('vt_music_tracks');
          request.onsuccess = () => resolve(Array.isArray(request.result)
            ? request.result.filter((track) => track?.source === 'local' && typeof track.path === 'string').map((track) => track.path)
            : []);
          request.onerror = () => reject(request.error);
        } catch (error) { reject(error); }
        finally { db.close(); }
      };
      });
    })()
  ` }]);
}

// ---- Library media access (vtmedia:// and file reads after a restart) ----
// In-memory grants (authorizedMusicRoots/Files) are lost on restart, so files
// already in the library are also allowed: registered music folders plus the
// local paths stored in the library database.
const AUDIO_FILE = /\.(mp3|flac|wav|m4a|aac|ogg|oga|opus|wma|alac|aiff|aif|ape|mp4|webm)$/i;
const MEDIA_MIME = {
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4',
  '.alac': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg',
  '.wma': 'audio/x-ms-wma', '.aiff': 'audio/aiff', '.aif': 'audio/aiff', '.ape': 'audio/x-ape', '.webm': 'audio/webm',
};
let libraryPathCache = { paths: new Set(), loadedAt: 0, loading: null };
const LIBRARY_PATH_REFRESH_MS = 3000;

async function libraryPaths(forceRefresh) {
  const contents = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
  if (!contents) return libraryPathCache.paths;
  const stale = Date.now() - libraryPathCache.loadedAt > LIBRARY_PATH_REFRESH_MS;
  if (!libraryPathCache.loadedAt || (forceRefresh && stale)) {
    libraryPathCache.loading ??= persistedLocalPaths(contents)
      .then((paths) => {
        libraryPathCache.paths = new Set(paths.filter((p) => typeof p === 'string' && path.isAbsolute(p)).map(normalizeFsPath));
        libraryPathCache.loadedAt = Date.now();
      })
      .catch(() => { libraryPathCache.loadedAt = Date.now(); })
      .finally(() => { libraryPathCache.loading = null; });
    await libraryPathCache.loading;
  }
  return libraryPathCache.paths;
}

async function isLibraryFileAllowed(filePath) {
  if (isAuthorizedPath(filePath)) return true;
  const folders = await readMusicFolders().catch(() => []);
  if (folders.some((folder) => pathWithinFolder(folder, filePath))) return true;
  const key = normalizeFsPath(filePath);
  if ((await libraryPaths(false)).has(key)) return true;
  return (await libraryPaths(true)).has(key);
}

// Chromium sends several range requests per track (start, seeks, the second crossfade deck);
// a granted file is not re-checked (permission, realpath, stat) for each of them.
const RESOLVED_AUDIO_TTL_MS = 2000;
const resolvedAudioCache = new Map();

/** Absolute, real, existing audio file that the library may read; otherwise null. */
async function resolveLibraryAudioFile(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !AUDIO_FILE.test(filePath)) return null;
  const cacheKey = normalizeFsPath(filePath);
  const cached = resolvedAudioCache.get(cacheKey);
  if (cached && Date.now() - cached.at < RESOLVED_AUDIO_TTL_MS) return { ...cached.file };
  if (!(await isLibraryFileAllowed(filePath))) return null;
  try {
    const actual = await fs.promises.realpath(filePath);
    if (actual !== path.resolve(filePath) && !(await isLibraryFileAllowed(actual))) return null;
    const stat = await fs.promises.stat(actual);
    if (!stat.isFile()) return null;
    const file = { path: actual, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
    if (resolvedAudioCache.size >= 64) resolvedAudioCache.delete(resolvedAudioCache.keys().next().value);
    resolvedAudioCache.set(cacheKey, { at: Date.now(), file });
    return { ...file };
  } catch {
    return null;
  }
}

// Error responses must not be cached either: Chromium would otherwise keep
// failing the same URL after the file reappears (e.g. a drive is plugged back in).
const noStore = { 'Cache-Control': 'no-store' };

async function serveLibraryMedia(request) {
  const url = new URL(request.url);
  if (url.hostname !== 'track') return new Response('Not found', { status: 404, headers: noStore });
  let requested;
  try {
    requested = decodeURIComponent(url.pathname.replace(/^\//, ''));
  } catch {
    return new Response('Bad request', { status: 400, headers: noStore });
  }
  const file = await resolveLibraryAudioFile(requested);
  if (!file) return new Response('Not found', { status: 404, headers: noStore });

  const headers = {
    'Content-Type': MEDIA_MIME[path.extname(file.path).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
  };
  const size = file.size;
  let start = 0;
  let end = size - 1;
  let status = 200;
  const range = request.headers.get('range');
  if (range && size > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match || (match[1] === '' && match[2] === '')) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    }
    if (match[1] === '') {
      start = Math.max(0, size - Number(match[2]));
    } else {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    }
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = String(size > 0 ? end - start + 1 : 0);
  if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers });
  const stream = fs.createReadStream(file.path, { start, end });
  return new Response(Readable.toWeb(stream), { status, headers });
}

ipcMain.handle('check-media-file', async (event, filePath) => {
  if (!isTrustedRenderer(event)) return false;
  return Boolean(await resolveLibraryAudioFile(filePath));
});

ipcMain.handle('media-file-stamp', async (event, filePath) => {
  if (!isLibraryRenderer(event)) return null;
  const file = await resolveLibraryAudioFile(filePath);
  return file ? JSON.stringify([file.size, file.mtimeMs, file.ctimeMs]) : null;
});

ipcMain.handle('scan-known-library-files', async (event, folder) => {
  if (!isLibraryRenderer(event)) return null;
  if (folder !== undefined && (typeof folder !== 'string' || !path.isAbsolute(folder))) return null;
  const [paths, roots] = await Promise.all([persistedLocalPaths(event.sender), readMusicFolders()]);
  const standalone = paths.filter((file) =>
    path.isAbsolute(file) && !roots.some((root) => pathWithinFolder(root, file)) &&
    (folder === undefined || path.relative(folder, path.dirname(file)) === ''));
  const scan = await scanLibraryFiles(standalone);
  const token = crypto.randomUUID();
  libraryFileScan?.controller.abort();
  libraryFileScan = {
    token, owner: event.sender.id, expiresAt: Date.now() + FILE_SCAN_IDLE_MS,
    controller: new AbortController(),
    entries: new Map(scan.files.map((entry) => [entry.path, entry])),
  };
  return { ...scan, token };
});

ipcMain.handle('read-known-library-file', async (event, token, filePath) => {
  const scan = libraryFileScan;
  if (!isLibraryRenderer(event) || !scan || scan.owner !== event.sender.id ||
      scan.token !== token || scan.expiresAt <= Date.now()) return null;
  const entry = scan.entries.get(filePath);
  if (!entry) return null;
  scan.expiresAt = Date.now() + FILE_SCAN_IDLE_MS;
  return readScannedLibraryFile(entry).catch(() => null);
});

ipcMain.handle('read-audio-metadata', async (event, filePath, token, priority, loudnessOnly) => {
  if (!isLibraryRenderer(event) || typeof filePath !== 'string' ||
      !path.isAbsolute(filePath) || !AUDIO_FILE.test(filePath)) return null;
  let actual;
  let scanSignal;
  if (token !== undefined) {
    const scan = libraryFileScan;
    if (!scan || scan.owner !== event.sender.id || scan.token !== token ||
        scan.expiresAt <= Date.now() || !scan.entries.get(filePath)?.isAudio) return null;
    actual = await fs.promises.realpath(filePath).catch(() => null);
    if (!actual || path.relative(filePath, actual) !== '') return null;
    scan.expiresAt = Date.now() + FILE_SCAN_IDLE_MS;
    scanSignal = scan.controller.signal;
  } else {
    actual = (await resolveLibraryAudioFile(filePath))?.path;
    if (!actual) return null;
  }
  const controller = new AbortController();
  if (event.sender.isDestroyed()) return null;
  const cancel = () => controller.abort();
  event.sender.once('destroyed', cancel);
  try {
    return await parseAudioPath(actual, {
      priority: priority === true,
      loudnessOnly: loudnessOnly === true,
      signal: scanSignal ? AbortSignal.any([scanSignal, controller.signal]) : controller.signal,
    });
  } finally {
    event.sender.removeListener('destroyed', cancel);
  }
});

ipcMain.handle('close-known-library-scan', (event, token) => {
  if (isLibraryRenderer(event) && libraryFileScan?.owner === event.sender.id && libraryFileScan.token === token) {
    libraryFileScan.controller.abort();
    libraryFileScan = undefined;
  }
});

ipcMain.handle('forget-music-folder', async (event, folder) => {
  if (!isTrustedRenderer(event) || typeof folder !== 'string' || !path.isAbsolute(folder)) return false;
  let wasRegistered = false;
  await writeMusicFolders((folders) => {
    wasRegistered = folders.includes(folder);
    return folders.filter((root) => root !== folder);
  });
  if (!wasRegistered) return false;
  for (const root of authorizedMusicRoots) {
    if (pathWithinFolder(folder, root)) authorizedMusicRoots.delete(root);
  }
  return true;
});

function canUseWindowsAudio(event) {
  return process.platform === 'win32' && event.sender === mainWindow?.webContents && isTrustedRenderer(event);
}

// Same rule as shared-mode playback, so single files already in the library also open in
// Exclusive after a restart instead of being copied over IPC.
async function resolveExclusiveFile(filePath) {
  return (await resolveLibraryAudioFile(filePath))?.path ?? null;
}

// Windows device/format changes (pushed by the native helper) refresh the renderer's output list.
windowsAudio.onWindowsAudioChange(() => {
  const target = mainWindow?.webContents;
  if (target && !target.isDestroyed()) target.send('windows-audio-changed');
});

ipcMain.handle('windows-audio-outputs', (event) => {
  if (!canUseWindowsAudio(event)) return null;
  return windowsAudio.readWindowsAudio(exclusiveAudio.exclusivePid());
});

ipcMain.handle('windows-audio-mpv', (event) => {
  if (!canUseWindowsAudio(event)) return null;
  return exclusiveAudio.configuredMpv();
});

ipcMain.handle('windows-audio-choose-mpv', async (event) => {
  if (!canUseWindowsAudio(event)) return null;
  const choice = await dialog.showOpenDialog(mainWindow, {
    title: 'Chọn tệp mpv.exe đã cài trên máy',
    properties: ['openFile'],
    filters: [{ name: 'mpv.exe', extensions: ['exe'] }],
  });
  if (choice.canceled || !choice.filePaths[0]) return null;
  const executable = await exclusiveAudio.saveMpv(choice.filePaths[0]);
  if (!executable) throw new Error('Hãy chọn đúng tệp mpv.exe.');
  return executable;
});

ipcMain.handle('windows-audio-install-mpv', (event) => {
  if (!canUseWindowsAudio(event)) return { ok: false, error: 'Chỉ cài được mpv trong ứng dụng Windows.' };
  return exclusiveAudio.installMpv();
});

ipcMain.handle('windows-audio-exclusive-start', (event, args) => {
  if (!canUseWindowsAudio(event) || typeof args?.id !== 'string' || args.id.length > 80) {
    return { ok: false, reason: 'Chế độ Exclusive chỉ có trong ứng dụng Windows.' };
  }
  return exclusiveAudio.startExclusive(args, resolveExclusiveFile, (data) => {
    if (!event.sender.isDestroyed()) event.sender.send('windows-audio-exclusive-event', data);
  });
});

ipcMain.handle('windows-audio-exclusive-control', async (event, id, action, value) => {
  if (!canUseWindowsAudio(event) || typeof id !== 'string') return false;
  if (action === 'stop') {
    await exclusiveAudio.stopExclusive(id);
    return true;
  }
  return exclusiveAudio.controlExclusive(id, action, value);
});

// Authorize a real file selected through the Chromium file picker.
ipcMain.handle('authorize-audio-file', async (event, filePath) => {
  if (!isTrustedRenderer(event) || typeof filePath !== 'string' || !path.isAbsolute(filePath)) return '';
  if (!/\.(mp3|flac|wav|m4a|aac|ogg|oga|opus|wma|alac|aiff|aif|ape|mp4|webm)$/i.test(filePath)) return '';
  try {
    const actualPath = await fs.promises.realpath(filePath);
    const stat = await fs.promises.stat(actualPath);
    if (!stat.isFile()) return '';
    authorizedMusicFiles.add(normalizeFsPath(actualPath));
    return actualPath;
  } catch {
    return '';
  }
});

// Read only files selected by the user or inside a folder selected in the app.
ipcMain.handle('read-file-buffer', async (event, filePath, maxBytes) => {
  if (!isTrustedRenderer(event) || typeof filePath !== 'string') return null;
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes <= 0)) return null;
  try {
    let actualPath = null;
    if (isAuthorizedPath(filePath)) {
      actualPath = await fs.promises.realpath(filePath);
      if (!isAuthorizedPath(actualPath)) return null;
    } else {
      // After a restart: audio files that already belong to the library.
      actualPath = (await resolveLibraryAudioFile(filePath))?.path;
      if (!actualPath) return null;
    }
    if (maxBytes !== undefined) {
      const file = await fs.promises.open(actualPath, 'r');
      try {
        const before = await file.stat();
        if (!before.isFile() || !before.size || before.size > maxBytes) return null;
        const data = new ArrayBuffer(before.size);
        const buffer = Buffer.from(data);
        let offset = 0;
        while (offset < buffer.length) {
          const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
          if (!bytesRead) return null;
          offset += bytesRead;
        }
        const after = await file.stat();
        return before.size === after.size && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs
          ? data
          : null;
      } finally {
        await file.close();
      }
    }
    const data = await fs.promises.readFile(actualPath);
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  } catch (err) {
    console.warn('[read-file-buffer] Lỗi đọc file:', filePath, err);
    return null;
  }
});

const credentialsPath = () => path.join(app.getPath('userData'), 'protected-credentials.bin');

async function readProtectedCredentials() {
  if (!safeStorage.isEncryptionAvailable()) return {};
  try {
    const data = safeStorage.decryptString(await fs.promises.readFile(credentialsPath()));
    const credentials = JSON.parse(data);
    return credentials && typeof credentials === 'object' ? credentials : {};
  } catch {
    return {};
  }
}

ipcMain.handle('read-protected-credentials', async (event) => {
  if (!isTrustedRenderer(event)) return {};
  return readProtectedCredentials();
});

ipcMain.handle('store-protected-credential', async (event, name, secret) => {
  if (!isTrustedRenderer(event) || !['subsonic', 'lastfm', 'listenbrainz'].includes(name)) return false;
  if (typeof secret !== 'string' || secret.length > 2_048 || !safeStorage.isEncryptionAvailable()) return false;

  const writeTask = credentialWriteQueue.then(async () => {
    const credentials = await readProtectedCredentials();
    if (secret) credentials[name] = secret;
    else delete credentials[name];
    const destination = credentialsPath();
    const temporaryPath = `${destination}.tmp`;
    await fs.promises.mkdir(path.dirname(destination), { recursive: true });
    await fs.promises.writeFile(temporaryPath, safeStorage.encryptString(JSON.stringify(credentials)));
    await fs.promises.rename(temporaryPath, destination);
    return true;
  });
  credentialWriteQueue = writeTask.catch(() => false);
  try {
    return await writeTask;
  } catch (err) {
    console.warn('[Credentials] Không thể lưu thông tin xác thực an toàn:', err);
    return false;
  }
});

// Set Window Opacity
ipcMain.handle('set-window-opacity', (event, opacity) => {
  if (!isTrustedRenderer(event)) return 1.0;
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (!targetWin || targetWin.isDestroyed()) return 1.0;
  const clamped = Math.max(0.1, Math.min(1.0, Number(opacity) || 1.0));
  targetWin.setOpacity(clamped);
  return clamped;
});

// Toggle Desktop Lyric Window
ipcMain.handle('toggle-desktop-lyric-window', (event, show) => {
  if (!isTrustedRenderer(event) || event.sender !== mainWindow?.webContents) return false;
  if (show) {
    createLyricWindow();
    return true;
  } else {
    if (lyricWindow && !lyricWindow.isDestroyed()) {
      lyricWindow.close();
      lyricWindow = null;
    }
    return false;
  }
});

// Sync Lyric events across windows
ipcMain.on('sync-desktop-lyric', (event, payload) => {
  if (!isTrustedRenderer(event) || event.sender !== mainWindow?.webContents) return;
  if (lyricWindow && !lyricWindow.isDestroyed()) {
    lastDesktopLyricData = payload;
    lyricWindow.webContents.send('on-desktop-lyric-sync', payload);
  }
});

// Skip buttons on the desktop lyric bar drive the main player
ipcMain.on('desktop-lyric-command', (event, command) => {
  if (!isTrustedRenderer(event) || event.sender !== lyricWindow?.webContents) return;
  if (!['prev', 'next', 'play-pause'].includes(command)) return;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('global-shortcut', command);
});

// Hold-to-move for the frameless desktop lyric window. Bounds are re-applied with the
// original size so the transparent window cannot creep larger on scaled displays.
let lyricDragOrigin = null;
ipcMain.on('desktop-lyric-drag', (event, payload) => {
  if (!isTrustedRenderer(event) || event.sender !== lyricWindow?.webContents) return;
  if (!lyricWindow || lyricWindow.isDestroyed() || !payload || typeof payload !== 'object') return;
  const { phase } = payload;
  if (phase === 'start') {
    lyricDragOrigin = lyricWindow.getBounds();
    return;
  }
  if (phase === 'end') {
    lyricDragOrigin = null;
    return;
  }
  if (phase !== 'move' || !lyricDragOrigin) return;
  const dx = Number(payload.dx);
  const dy = Number(payload.dy);
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  lyricWindow.setBounds({
    x: Math.round(lyricDragOrigin.x + dx),
    y: Math.round(lyricDragOrigin.y + dy),
    width: lyricDragOrigin.width,
    height: lyricDragOrigin.height,
  });
});

ipcMain.on('desktop-lyric-ready', (event) => {
  if (!isTrustedRenderer(event) || event.sender !== lyricWindow?.webContents || !lastDesktopLyricData) return;
  event.sender.send('on-desktop-lyric-sync', lastDesktopLyricData);
});

// Playback state update from renderer for Tray & Web Remote
ipcMain.on('update-playback-state', (event, data) => {
  if (!isTrustedRenderer(event) || !data || typeof data !== 'object') return;
  const previous = currentPlaybackState;
  broadcastRemoteState(data);
  if (previous.title !== currentPlaybackState.title ||
      previous.artist !== currentPlaybackState.artist ||
      previous.isPlaying !== currentPlaybackState.isPlaying) updateTrayMenu();
});

// Web Remote: state, switch, QR re-issue and device management
ipcMain.handle('get-web-remote-state', (event) => (isTrustedRenderer(event) ? webRemote.snapshot() : null));
ipcMain.handle('get-remote-info', (event) => {
  if (!isTrustedRenderer(event)) return null;
  const state = webRemote.snapshot();
  return state.running ? state : null;
});
ipcMain.handle('set-web-remote-enabled', (event, enabled) =>
  (isTrustedRenderer(event) ? webRemote.setEnabled(enabled === true) : null));
ipcMain.handle('rotate-web-remote-pairing', (event) => (isTrustedRenderer(event) ? webRemote.rotatePairing() : null));
ipcMain.handle('revoke-web-remote-device', (event, id) =>
  (isTrustedRenderer(event) && typeof id === 'string' ? webRemote.revokeDevice(id) : null));

// Open HTML User Guide in external default browser
ipcMain.handle('open-guide', (event) => {
  if (!isTrustedRenderer(event)) return false;
  const guidePath = app.isPackaged
    ? path.join(process.resourcesPath, '../guide.html')
    : path.join(__dirname, '../guide.html');
  if (fs.existsSync(guidePath)) {
    shell.openPath(guidePath);
    return true;
  } else {
    shell.openExternal('https://vppdangngoan.shop');
    return false;
  }
});

// Close / Minimize Window
ipcMain.handle('close-window', (event) => {
  if (!isTrustedRenderer(event)) return false;
  const targetWin = BrowserWindow.fromWebContents(event.sender);
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.close();
  }
});

ipcMain.handle('minimize-window', (event) => {
  if (!isTrustedRenderer(event)) return false;
  const targetWin = BrowserWindow.fromWebContents(event.sender);
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.minimize();
  }
});

// Register Global System Hotkeys
function registerGlobalHotkeys() {
  try {
    // Play / Pause
    globalShortcut.register('CommandOrControl+Alt+Space', () => {
      mainWindow?.webContents.send('global-shortcut', 'play-pause');
    });

    // Next Track
    globalShortcut.register('CommandOrControl+Alt+Right', () => {
      mainWindow?.webContents.send('global-shortcut', 'next');
    });

    // Previous Track
    globalShortcut.register('CommandOrControl+Alt+Left', () => {
      mainWindow?.webContents.send('global-shortcut', 'prev');
    });

    // Volume Up (+5%)
    globalShortcut.register('CommandOrControl+Alt+Up', () => {
      mainWindow?.webContents.send('global-shortcut', 'volume-up');
    });

    // Volume Down (-5%)
    globalShortcut.register('CommandOrControl+Alt+Down', () => {
      mainWindow?.webContents.send('global-shortcut', 'volume-down');
    });

    // Toggle Mute
    globalShortcut.register('CommandOrControl+Alt+M', () => {
      mainWindow?.webContents.send('global-shortcut', 'toggle-mute');
    });
  } catch (err) {
    console.warn('Could not register some global hotkeys:', err);
  }
}

// Discord Rich Presence Handler
ipcMain.on('update-discord-presence', (event, data) => {
  if (!isTrustedRenderer(event)) return;
  if (data && typeof data === 'object' && typeof data.title === 'string' && data.title.trim()) {
    discordRpc.setActivity({
      title: data.title.slice(0, 128),
      artist: typeof data.artist === 'string' ? data.artist.slice(0, 128) : '',
      isPlaying: Boolean(data.isPlaying),
      position: Number.isFinite(Number(data.position)) ? Math.max(0, Number(data.position)) : 0,
      duration: Number.isFinite(Number(data.duration)) ? Math.max(0, Number(data.duration)) : 0,
    });
  } else {
    discordRpc.clearActivity();
  }
});

// Save Sidecar Lyric to disk next to the audio file
ipcMain.handle('save-sidecar-lyric', async (event, payload) => {
  const { audioFilePath, lrcContent } = payload && typeof payload === 'object' ? payload : {};
  if (!isTrustedRenderer(event)) return { ok: false, error: 'Không có quyền.' };
  if (typeof lrcContent !== 'string' || !lrcContent.trim() || lrcContent.length > 1_000_000) {
    return { ok: false, error: 'Nội dung lời bài hát trống hoặc quá lớn.' };
  }
  try {
    // Same rule as playback: granted this session, in a music folder, or already in the library.
    const audio = await resolveLibraryAudioFile(audioFilePath);
    if (!audio) return { ok: false, error: 'Không tìm thấy tệp nhạc hoặc ứng dụng chưa được cấp quyền thư mục này.' };
    const actualAudioPath = audio.path;
    const ext = path.extname(actualAudioPath);
    const targetLrcPath = actualAudioPath.slice(0, -ext.length) + '.lrc';
    // Never write through a link planted at the target name.
    const existing = await fs.promises.lstat(targetLrcPath).catch(() => null);
    if (existing && !existing.isFile()) return { ok: false, error: 'Tệp .lrc đích không phải tệp thường.' };
    await fs.promises.writeFile(targetLrcPath, lrcContent.trim(), 'utf-8');
    console.log(`[Sidecar Lyric] Đã lưu tệp lời bài hát thành công: ${targetLrcPath}`);
    return { ok: true, path: targetLrcPath };
  } catch (err) {
    console.warn('[Sidecar Lyric] Không thể lưu tệp .lrc trên đĩa:', err);
    return { ok: false, error: err.message };
  }
});

// Automatic Sidecar Lyric Reader (.lrc / .txt located right next to the audio file)
ipcMain.handle('read-sidecar-lyric', async (event, audioFilePath) => {
  if (!isTrustedRenderer(event)) return null;

  try {
    // Same rule as playback, so lyrics of library files still load after a restart.
    const audio = await resolveLibraryAudioFile(audioFilePath);
    if (!audio) return null;
    audioFilePath = audio.path;
    const ext = path.extname(audioFilePath);
    const basePath = audioFilePath.slice(0, -ext.length);
    const dir = path.dirname(audioFilePath);
    const baseName = path.basename(basePath).trim().toLowerCase();

    // 1. Direct same-name check (e.g. Song.lrc, Song.LRC, Song.txt)
    const readCandidate = async (candidate) => {
      try {
        const realCandidate = await fs.promises.realpath(candidate);
        // Only lyric files that really sit next to the audio file (no links elsewhere).
        const besideAudio = normalizeFsPath(path.dirname(realCandidate)) === normalizeFsPath(dir);
        if (!/\.(lrc|txt)$/i.test(realCandidate) || (!besideAudio && !isAuthorizedPath(realCandidate))) return null;
        const stat = await fs.promises.stat(realCandidate);
        if (!stat.isFile() || stat.size > 1_000_000) return null;
        const content = await fs.promises.readFile(realCandidate, 'utf-8');
        return content.trim() ? { path: realCandidate, content: content.trim() } : null;
      } catch {
        return null;
      }
    };

    const directExtensions = ['.lrc', '.LRC', '.txt', '.TXT'];
    for (const directExt of directExtensions) {
      const candidate = basePath + directExt;
      const result = await readCandidate(candidate);
      if (result) {
        console.log(`[Sidecar Lyric] Đã tìm thấy tệp lời cạnh bài hát: ${result.path}`);
        return result;
      }
    }

    // 2. Scan directory for matching name (case-insensitive & whitespace trimmed)
    try {
      const files = await fs.promises.readdir(dir);
      for (const f of files) {
        const fExt = path.extname(f).toLowerCase();
        if (fExt === '.lrc' || fExt === '.txt') {
          const fBase = f.slice(0, -fExt.length).trim().toLowerCase();
          if (fBase === baseName) {
            const fullPath = path.join(dir, f);
            const result = await readCandidate(fullPath);
            if (result) {
              console.log(`[Sidecar Lyric] Đã tìm thấy tệp lời cạnh bài hát (case-insensitive): ${result.path}`);
              return result;
            }
          }
        }
      }
    } catch {
      return null;
    }
  } catch (err) {
    console.warn('[Sidecar Lyric] Lỗi đọc tệp lời trên đĩa:', audioFilePath, err);
  }

  return null;
});

app.whenReady().then(() => {
  protocol.handle('vtmedia', (request) => serveLibraryMedia(request).catch((err) => {
    console.warn('[vtmedia] Lỗi phát tệp:', err);
    return new Response('Error', { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }));
  createWindow();
  setupTray();
  webRemote.startIfEnabled();
  registerGlobalHotkeys();
  discordRpc.connect();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  exclusiveAudio.stopExclusive();
  windowsAudio.stopWindowsAudio();
  globalShortcut.unregisterAll();
  stopRemoteServer();
});

app.on('before-quit', () => { app.isQuitting = true; });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
