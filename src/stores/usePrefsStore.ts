import { create } from 'zustand';

export type EffectsLevel = 'full' | 'light' | 'off';

/** App-level preferences. Kept in localStorage so they are readable synchronously at startup. */
export interface Prefs {
  /** 'home' always opens the home page; 'last' reopens the tab used last time. */
  startupTab: 'home' | 'last';
  /** Restore the previous play queue (paused) when the app starts. */
  restoreQueue: boolean;
  /** Remember volume, speed, repeat and crossfade between launches. */
  rememberPlayback: boolean;
  /** Closing the window while music plays shrinks it to the mini player instead of hiding or quitting. */
  miniOnClose: boolean;
  /** Check podcast feeds for new episodes when the app starts. */
  podcastAutoRefresh: boolean;
  podcastSkipBack: number;
  podcastSkipForward: number;
  /** Seconds before the end of a podcast at which it counts as played. */
  podcastPlayedThreshold: number;
  /** Bitrate tối đa (kbps) khi phát từ máy chủ Subsonic; 0 = nguyên gốc (không chuyển mã). */
  subsonicMaxBitRate: number;
  /** Background visual effects: 'full' = everything, 'light' = static backdrops, 'off' = plain and cheapest. */
  effects: EffectsLevel;
  /** Nối liền hai bài kế tiếp không để khoảng lặng (kể cả cùng album). */
  gapless: boolean;
  /** Hết hàng đợi thì tự chọn bài liên quan trong thư viện để phát tiếp. */
  autoplayRelated: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  startupTab: 'home',
  restoreQueue: true,
  rememberPlayback: true,
  miniOnClose: true,
  podcastAutoRefresh: true,
  podcastSkipBack: 15,
  podcastSkipForward: 30,
  podcastPlayedThreshold: 30,
  subsonicMaxBitRate: 0,
  effects: 'full',
  gapless: false,
  autoplayRelated: false,
};

const PREFS_KEY = 'vt_music_prefs';
const LAST_TAB_KEY = 'vt_music_last_tab';
const VALID_TABS = new Set(['home', 'songs', 'albums', 'artists', 'playlists', 'radio', 'podcasts', 'subsonic', 'library']);

export function readPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const prefs = { ...DEFAULT_PREFS, ...(raw ? (JSON.parse(raw) as Partial<Prefs>) : {}) };
    if (prefs.effects !== 'full' && prefs.effects !== 'light' && prefs.effects !== 'off') prefs.effects = 'full';
    return prefs;
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveLastTab(tab: string): void {
  try {
    localStorage.setItem(LAST_TAB_KEY, tab);
  } catch {
    /* best effort */
  }
}

/** The tab to show on launch: Home unless the user chose to reopen the last one. */
export function startupTab(): string {
  if (readPrefs().startupTab !== 'last') return 'home';
  try {
    const tab = localStorage.getItem(LAST_TAB_KEY);
    return tab && VALID_TABS.has(tab) ? tab : 'home';
  } catch {
    return 'home';
  }
}

interface PrefsState extends Prefs {
  setPref: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void;
}

export const usePrefsStore = create<PrefsState>((set, get) => ({
  ...readPrefs(),
  setPref: (key, value) => {
    set({ [key]: value } as Partial<PrefsState>);
    const { setPref: _setPref, ...prefs } = get();
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (error) {
      console.warn('Failed to save preferences:', error);
    }
  },
}));
