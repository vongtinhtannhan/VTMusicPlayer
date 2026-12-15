import { create } from 'zustand';

export type NowPlayingTab = 'lyrics' | 'queue';
export type CoverStyle = 'vinyl' | 'square';

const COVER_STYLE_KEY = 'vt_now_playing_cover_style';

function readCoverStyle(): CoverStyle {
  try {
    return localStorage.getItem(COVER_STYLE_KEY) === 'square' ? 'square' : 'vinyl';
  } catch {
    return 'vinyl';
  }
}

interface NowPlayingState {
  isOpen: boolean;
  tab: NowPlayingTab;
  coverStyle: CoverStyle;
  open: (tab?: NowPlayingTab) => void;
  close: () => void;
  setTab: (tab: NowPlayingTab) => void;
  toggleCoverStyle: () => void;
}

export const useNowPlayingStore = create<NowPlayingState>((set, get) => ({
  isOpen: false,
  tab: 'lyrics',
  coverStyle: readCoverStyle(),
  open: (tab) => set({ isOpen: true, ...(tab ? { tab } : {}) }),
  close: () => set({ isOpen: false }),
  setTab: (tab) => set({ tab }),
  toggleCoverStyle: () => {
    const coverStyle: CoverStyle = get().coverStyle === 'vinyl' ? 'square' : 'vinyl';
    set({ coverStyle });
    try {
      localStorage.setItem(COVER_STYLE_KEY, coverStyle);
    } catch {
      /* a per-viewer convenience; the default is fine */
    }
  },
}));
