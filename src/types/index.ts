export interface Track {
  id: string;
  queueEntryId?: string;
  title: string;
  artist: string;
  album: string;
  year?: number;
  duration: number; // in seconds
  genre?: string;
  trackNumber?: number;
  coverUrl?: string; // remote URL (or a legacy data URL awaiting migration); takes precedence over coverId
  coverId?: string; // Cover art kept in CoverStore (local tracks)
  coverArtId?: string; // Remote cover identifier, never an authenticated URL
  albumId?: string; // Remote album identifier (Subsonic)
  source: 'local' | 'subsonic' | 'radio' | 'podcast';
  url: string; // file blob url or streaming url
  fileHandle?: File;
  path?: string;
  fileName?: string;
  scanFingerprint?: string;
  metadataCheck?: {
    version: number;
    fingerprint: string;
    fileStamp?: string;
    bitDepth: 'known' | 'unknown' | 'not-applicable';
  };
  
  // Technical Audio Specifications
  bitrate?: number; // in bps (e.g. 320000) or kbps (e.g. 320)
  format?: string; // e.g. 'FLAC', 'MP3', 'WAV', 'M4A', 'AAC', 'OGG'
  codec?: string; // e.g. 'FLAC', 'MPEG 1 Layer 3', 'AAC-LC', 'PCM'
  size?: number; // File size in bytes
  sampleRate?: number; // Sample rate in Hz, e.g. 44100, 48000, 96000, 192000
  bitsPerSample?: number; // Bit depth: 16, 24, 32
  channels?: number; // 1 (Mono), 2 (Stereo), 6 (5.1 Surround)
  isLossless?: boolean; // True for FLAC, ALAC, WAV, AIFF
  isHiRes?: boolean; // True for >= 24-bit / 48kHz or > 48kHz

  /** Điểm đánh giá của người dùng, 1–5 (không có = chưa chấm). */
  rating?: number;
  isFavorite?: boolean;
  /** When the track was last marked as favourite (ms). Missing on favourites saved by older versions. */
  favoritedAt?: number;
  dateAdded: number;
  localLrcText?: string; // Embedded or sidecar .lrc content
  coverMetadataChecked?: boolean;
  isLiveStream?: boolean;
}

export interface LyricWord {
  text: string;
  time: number; // start, seconds
  end: number; // seconds
  space?: boolean; // a space follows this word in the line text
}

export interface LyricLine {
  time: number; // in seconds
  text: string;
  duration?: number; // in seconds until next line
  translation?: string; // Translated lyric line (EN <-> VI)
  words?: LyricWord[]; // word (or syllable) timing, from enhanced LRC or TTML
}

export interface LyricsData {
  id?: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
  instrumental: boolean;
  plainLyrics?: string;
  syncedLyrics?: string;
  parsedLines: LyricLine[];
  source?: 'local_file' | 'lrclib' | 'manual' | 'betterlyrics' | 'lyricsplus' | 'kugou';
  detectedLang?: string; // e.g. 'en', 'vi', 'ja', 'ko'
  targetLang?: string; // 'vi' or 'en'
}

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  coverUrl?: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface SubsonicServerConfig {
  url: string;
  username: string;
  password?: string;
  token?: string;
  salt?: string;
  /** Non-secret, fixed salt so cover-art URLs stay identical across launches (browser HTTP cache hits). */
  coverSalt?: string;
  isNavidrome?: boolean;
  connected: boolean;
  serverName?: string;
  version?: string;
  lastScanStatus?: {
    count?: number;
    lastScan?: string;
    scanning?: boolean;
  };
  syncInfo?: {
    lastSyncTimestamp?: number;
    syncedTrackCount: number;
    syncedAlbumCount: number;
    lastSyncDurationMs?: number;
    /** Server scan marker at the time of the last complete sync; unchanged means nothing to fetch. */
    lastScan?: string;
    lastScanCount?: number;
  };
}

export interface WebRemoteDevice {
  id: string;
  name: string;
  pairedAt: number;
  lastSeen: number | null;
  online: boolean;
}

export interface WebRemoteState {
  /** The user's switch; the server starts with the app while it is on. */
  enabled: boolean;
  running: boolean;
  ip: string;
  port: number;
  url: string;
  /** URL for the QR code; opening it pairs the phone immediately. */
  pairUrl: string | null;
  pairingCode: string | null;
  devices: WebRemoteDevice[];
}

export interface RadioStation {
  id: string;
  name: string;
  genre: string;
  url: string;
  coverUrl: string;
  description?: string;
}

export interface PodcastEpisode {
  id: string;
  title: string;
  description: string;
  audioUrl: string;
  pubDate: string;
  duration: number;
  channelTitle: string;
  coverUrl: string;
  playbackPosition: number;
  isCompleted: boolean;
}

export interface PodcastChannel {
  id: string;
  title: string;
  author: string;
  description: string;
  coverUrl: string;
  feedUrl: string;
  episodes: PodcastEpisode[];
  /** When the feed was last fetched successfully. */
  lastUpdated?: number;
}

export interface ScrobbleConfig {
  lastFmEnabled: boolean;
  lastFmUsername: string;
  lastFmApiKey: string;
  listenBrainzEnabled: boolean;
  listenBrainzToken: string;
  scrobbleThresholdPercent: number;
}

export type RepeatMode = 'off' | 'all' | 'one';
export type ActiveTab = 'home' | 'songs' | 'albums' | 'artists' | 'playlists' | 'subsonic' | 'radio' | 'podcasts' | 'library';

export interface MusicFolderScan {
  folderPaths: string[];
  files: Array<{
    name: string;
    path: string;
    size: number;
    mtimeMs: number;
    ctimeMs: number;
    isAudio: boolean;
    isLyric: boolean;
  }>;
  errors: string[];
  missingPaths: string[];
  token?: string;
}

export interface WindowsAudioEndpoint {
  id: string;
  name: string | null;
  connection: 'usb' | 'bluetooth' | 'hdmi' | 'spdif' | 'internal' | 'unknown';
  mix: { sampleRate: number; channels: number } | null;
  playing: boolean;
  /** PCM rates / bit depths the device accepts in WASAPI Exclusive; null when unknown (device busy). */
  exclusive?: { rates: number[]; bits: number[] } | null;
}

export interface WindowsAudioSnapshot {
  defaultId: string | null;
  endpoints: WindowsAudioEndpoint[];
}

export interface ExclusiveAudioOutput {
  duration: number;
  endpointId: string;
  endpointName: string | null;
  decoded: { sampleRate: number; channels: number; format: string };
  output: { sampleRate: number; channels: number; format: string };
  /** Bit depth read from the file header. */
  sourceDepth?: { bits: number; float: boolean } | null;
  /** Codec name reported by mpv, and whether it is a lossy codec (AAC, MP3...). */
  codec?: string | null;
  lossy?: boolean;
  /** Software-side check that nothing alters the signal on its way to WASAPI. */
  verdict?: {
    bitPerfect: boolean;
    checks: Array<{ id: 'exclusive' | 'rate' | 'channels' | 'format' | 'processing'; ok: boolean | null; detail: string }>;
  } | null;
}

export type ExclusiveAudioResult = ({ ok: true } & ExclusiveAudioOutput)
  | { ok: false; reason: string; needsCopy?: boolean };

export type ExclusiveAudioEvent = { id: string } & (
  { type: 'time'; position: number } | { type: 'ended' } | { type: 'interrupted'; reason: string }
);

export interface EqualizerPreset {
  name: string;
  gains: number[];
}

declare global {
  interface Window {
    electronAPI?: {
      isElectron: boolean;
      platform: string;
      updateDiscordPresence?: (data: {
        title: string;
        artist: string;
        duration: number;
        position: number;
        isPlaying: boolean;
      }) => void;
      onGlobalShortcut?: (callback: (action: string) => void) => void;
      setMiniOnClose?: (enabled: boolean) => Promise<boolean>;
      onEnterMiniPlayer?: (callback: () => void) => () => void;
      readSidecarLyric?: (
        audioFilePath: string
      ) => Promise<{ path: string; content: string } | null>;
      getPathForFile?: (file: File) => Promise<string>;
      saveSidecarLyric?: (data: {
        audioFilePath: string;
        lrcContent: string;
      }) => Promise<{ ok: boolean; path?: string; error?: string }>;
      setMiniPlayer?: (isMini: boolean) => Promise<boolean>;
      setAlwaysOnTop?: (isPinned: boolean) => Promise<boolean>;
      isAlwaysOnTop?: () => Promise<boolean>;
      selectMusicFolder?: (defaultPath?: string) => Promise<MusicFolderScan | null>;
      listMusicFolders?: () => Promise<string[]>;
      rescanMusicFolder?: (folder: string, knownPaths: string[]) => Promise<MusicFolderScan | null>;
      scanKnownLibraryFiles?: (folder?: string) => Promise<MusicFolderScan | null>;
      readKnownLibraryFile?: (token: string, filePath: string) => Promise<ArrayBuffer | null>;
      onPrepareQuit?: (callback: () => Promise<void>) => () => void;
      readAudioMetadata?: (filePath: string, token?: string, priority?: boolean) =>
        Promise<import('../services/metadataParser').NativeAudioMetadata | null>;
      readAudioLoudness?: (filePath: string) =>
        Promise<import('../services/metadataParser').NativeLoudnessMetadata | null>;
      getMediaFileStamp?: (filePath: string) => Promise<string | null>;
      closeKnownLibraryScan?: (token: string) => Promise<void>;
      forgetMusicFolder?: (folder: string) => Promise<boolean>;
      readWindowsAudioOutputs?: () => Promise<WindowsAudioSnapshot | null>;
      getMpvExecutable?: () => Promise<string | null>;
      chooseMpvExecutable?: () => Promise<string | null>;
      /** Installs the official mpv build with WinGet for the current user. */
      installMpv?: () => Promise<{ ok: boolean; path?: string; error?: string }>;
      startExclusiveAudio?: (args: { id: string; path?: string; filename: string; deviceId: string; bytes?: ArrayBuffer }) => Promise<ExclusiveAudioResult>;
      controlExclusiveAudio?: (id: string, action: 'play' | 'pause' | 'seek' | 'stop', value?: number) => Promise<boolean>;
      onWindowsAudioChanged?: (callback: () => void) => () => void;
      onExclusiveAudioEvent?: (callback: (event: ExclusiveAudioEvent) => void) => () => void;
      readFileBuffer?: (filePath: string, maxBytes?: number) => Promise<ArrayBuffer | null>;
      /** LRC text from Kugou (called from the main process: Kugou blocks browser requests). */
      fetchKugouLyrics?: (query: { title: string; artist: string; durationMs: number }) => Promise<string | null>;
      /** Deezer track search (main process: Deezer sends no CORS headers). */
      searchDeezerTracks?: (query: string) => Promise<{ id: number; title: string; artist: string; album: string; duration: number; cover: string }[]>;
      /** True when the file exists and may be streamed through vtmedia://. */
      checkMediaFile?: (filePath: string) => Promise<boolean>;
      setWindowOpacity?: (opacity: number) => Promise<number>;
      toggleDesktopLyricWindow?: (show: boolean) => Promise<boolean>;
      syncDesktopLyric?: (data: {
        trackTitle: string;
        artist: string;
        currentLine: string;
        nextLine?: string;
        translation?: string;
        progress: number;
        isPlaying: boolean;
      }) => void;
      onDesktopLyricSync?: (callback: (data: any) => void) => () => void;
      onDesktopLyricStatus?: (callback: (isOpen: boolean) => void) => () => void;
      desktopLyricCommand?: (command: 'prev' | 'next' | 'play-pause') => void;
      desktopLyricDrag?: (phase: 'start' | 'move' | 'end', dx: number, dy: number) => void;
      closeWindow?: () => void;
      minimizeWindow?: () => void;
      getRemoteInfo?: () => Promise<WebRemoteState | null>;
      getWebRemoteState?: () => Promise<WebRemoteState | null>;
      setWebRemoteEnabled?: (enabled: boolean) => Promise<WebRemoteState | null>;
      rotateWebRemotePairing?: () => Promise<WebRemoteState | null>;
      revokeWebRemoteDevice?: (id: string) => Promise<WebRemoteState | null>;
      readProtectedCredentials?: () => Promise<{
        subsonic?: string;
        lastfm?: string;
        listenbrainz?: string;
      }>;
      storeProtectedCredential?: (name: 'subsonic' | 'lastfm' | 'listenbrainz', secret: string) => Promise<boolean>;
      openGuide?: () => Promise<boolean>;
      updatePlaybackState?: (data: {
        title: string;
        artist: string;
        coverUrl?: string;
        isPlaying: boolean;
        currentTime: number;
        duration: number;
        volume: number;
      }) => void;
      onRemoteVolume?: (callback: (val: number) => void) => () => void;
      onRemoteSeek?: (callback: (sec: number) => void) => () => void;
    };
  }
}
