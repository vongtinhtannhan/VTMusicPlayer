const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,
  onPrepareQuit: (callback) => {
    const handler = async (_event, id) => {
      let saved = false;
      try { await callback(); saved = true; } catch { /* Report failure to the main window. */ }
      ipcRenderer.send('quit-save-result', id, saved);
    };
    ipcRenderer.on('prepare-quit', handler);
    return () => ipcRenderer.removeListener('prepare-quit', handler);
  },

  updateDiscordPresence: (data) => {
    ipcRenderer.send('update-discord-presence', data);
  },

  setMiniOnClose: (enabled) => {
    return ipcRenderer.invoke('set-mini-on-close', enabled);
  },

  onEnterMiniPlayer: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('enter-mini-player', handler);
    return () => ipcRenderer.removeListener('enter-mini-player', handler);
  },

  onGlobalShortcut: (callback) => {
    const handler = (_event, action) => callback(action);
    ipcRenderer.on('global-shortcut', handler);
    return () => ipcRenderer.removeListener('global-shortcut', handler);
  },

  getPathForFile: async (file) => {
    const filePath = webUtils.getPathForFile(file);
    if (!filePath) return '';
    return ipcRenderer.invoke('authorize-audio-file', filePath);
  },

  readSidecarLyric: (audioFilePath) => {
    return ipcRenderer.invoke('read-sidecar-lyric', audioFilePath);
  },

  saveSidecarLyric: (data) => {
    return ipcRenderer.invoke('save-sidecar-lyric', data);
  },

  setMiniPlayer: (isMini) => {
    return ipcRenderer.invoke('set-mini-player', isMini);
  },

  setAlwaysOnTop: (isPinned) => {
    return ipcRenderer.invoke('set-always-on-top', isPinned);
  },

  isAlwaysOnTop: () => {
    return ipcRenderer.invoke('is-always-on-top');
  },

  selectMusicFolder: (defaultPath) => {
    return ipcRenderer.invoke('select-music-folder', defaultPath);
  },

  listMusicFolders: () => ipcRenderer.invoke('list-music-folders'),
  rescanMusicFolder: (folder, knownPaths) => ipcRenderer.invoke('rescan-music-folder', folder, knownPaths),
  scanKnownLibraryFiles: (folder) => ipcRenderer.invoke('scan-known-library-files', folder),
  readKnownLibraryFile: (token, filePath) => ipcRenderer.invoke('read-known-library-file', token, filePath),
  readAudioMetadata: (filePath, token, priority) => ipcRenderer.invoke('read-audio-metadata', filePath, token, priority),
  readAudioLoudness: (filePath) => ipcRenderer.invoke('read-audio-metadata', filePath, undefined, false, true),
  getMediaFileStamp: (filePath) => ipcRenderer.invoke('media-file-stamp', filePath),
  closeKnownLibraryScan: (token) => ipcRenderer.invoke('close-known-library-scan', token),
  forgetMusicFolder: (folder) => ipcRenderer.invoke('forget-music-folder', folder),

  readWindowsAudioOutputs: () => ipcRenderer.invoke('windows-audio-outputs'),
  getMpvExecutable: () => ipcRenderer.invoke('windows-audio-mpv'),
  chooseMpvExecutable: () => ipcRenderer.invoke('windows-audio-choose-mpv'),
  installMpv: () => ipcRenderer.invoke('windows-audio-install-mpv'),
  startExclusiveAudio: (args) => ipcRenderer.invoke('windows-audio-exclusive-start', args),
  controlExclusiveAudio: (id, action, value) => ipcRenderer.invoke('windows-audio-exclusive-control', id, action, value),
  onWindowsAudioChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('windows-audio-changed', listener);
    return () => ipcRenderer.removeListener('windows-audio-changed', listener);
  },
  onExclusiveAudioEvent: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('windows-audio-exclusive-event', listener);
    return () => ipcRenderer.removeListener('windows-audio-exclusive-event', listener);
  },

  checkMediaFile: (filePath) => ipcRenderer.invoke('check-media-file', filePath),

  fetchKugouLyrics: (query) => ipcRenderer.invoke('lyrics-kugou', query),

  searchDeezerTracks: (query) => ipcRenderer.invoke('metadata-deezer', query),

  readFileBuffer: (filePath, maxBytes) => {
    return ipcRenderer.invoke('read-file-buffer', filePath, maxBytes);
  },

  setWindowOpacity: (opacity) => {
    return ipcRenderer.invoke('set-window-opacity', opacity);
  },

  toggleDesktopLyricWindow: (show) => {
    return ipcRenderer.invoke('toggle-desktop-lyric-window', show);
  },

  syncDesktopLyric: (data) => {
    ipcRenderer.send('sync-desktop-lyric', data);
  },

  onDesktopLyricSync: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('on-desktop-lyric-sync', handler);
    ipcRenderer.send('desktop-lyric-ready');
    return () => ipcRenderer.removeListener('on-desktop-lyric-sync', handler);
  },

  // Desktop lyric window -> player: 'prev' | 'next' | 'play-pause'
  desktopLyricCommand: (command) => {
    ipcRenderer.send('desktop-lyric-command', command);
  },

  // Desktop lyric window hold-to-move: phase 'start' | 'move' | 'end', offset in screen DIPs
  desktopLyricDrag: (phase, dx, dy) => {
    ipcRenderer.send('desktop-lyric-drag', { phase, dx, dy });
  },

  onDesktopLyricStatus: (callback) => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on('desktop-lyric-status', handler);
    return () => ipcRenderer.removeListener('desktop-lyric-status', handler);
  },

  closeWindow: () => {
    ipcRenderer.invoke('close-window');
  },

  minimizeWindow: () => {
    ipcRenderer.invoke('minimize-window');
  },

  getRemoteInfo: () => {
    return ipcRenderer.invoke('get-remote-info');
  },

  setWebRemoteEnabled: (enabled) => {
    return ipcRenderer.invoke('set-web-remote-enabled', enabled);
  },

  getWebRemoteState: () => {
    return ipcRenderer.invoke('get-web-remote-state');
  },

  rotateWebRemotePairing: () => {
    return ipcRenderer.invoke('rotate-web-remote-pairing');
  },

  revokeWebRemoteDevice: (id) => {
    return ipcRenderer.invoke('revoke-web-remote-device', id);
  },

  readProtectedCredentials: () => {
    return ipcRenderer.invoke('read-protected-credentials');
  },

  storeProtectedCredential: (name, secret) => {
    return ipcRenderer.invoke('store-protected-credential', name, secret);
  },

  openGuide: () => {
    return ipcRenderer.invoke('open-guide');
  },

  updatePlaybackState: (data) => {
    ipcRenderer.send('update-playback-state', data);
  },

  onRemoteVolume: (callback) => {
    const handler = (_event, val) => callback(val);
    ipcRenderer.on('remote-volume', handler);
    return () => ipcRenderer.removeListener('remote-volume', handler);
  },

  onRemoteSeek: (callback) => {
    const handler = (_event, sec) => callback(sec);
    ipcRenderer.on('remote-seek', handler);
    return () => ipcRenderer.removeListener('remote-seek', handler);
  },
});
