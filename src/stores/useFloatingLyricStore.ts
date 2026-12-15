import { create } from 'zustand';
import { get, set } from 'idb-keyval';

interface FloatingLyricState {
  isOpen: boolean;
  opacity: number; // 0.1 to 1.0
  isPinned: boolean;
  isLocked: boolean; // disable dragging
  fontSize: 'sm' | 'base' | 'lg' | 'xl';
  showTranslation: boolean;
  position: { x: number; y: number } | null;
  isExternalWindowOpen: boolean;

  initFloatingLyricSettings: () => Promise<void>;
  toggleOpen: (open?: boolean) => void;
  setOpacity: (opacity: number) => void;
  togglePinned: () => void;
  toggleLocked: () => void;
  setFontSize: (size: 'sm' | 'base' | 'lg' | 'xl') => void;
  toggleTranslation: () => void;
  setPosition: (pos: { x: number; y: number }) => void;
  setExternalWindowOpen: (isOpen: boolean) => void;
  toggleExternalWindow: () => Promise<void>;
}

const STORAGE_KEY = 'vt_music_floating_lyric_settings';

export const useFloatingLyricStore = create<FloatingLyricState>((setStore, getStore) => ({
  isOpen: false,
  opacity: 0.85,
  isPinned: true,
  isLocked: false,
  fontSize: 'base',
  showTranslation: true,
  position: null,
  isExternalWindowOpen: false,

  initFloatingLyricSettings: async () => {
    try {
      const saved = await get<{
        opacity?: number;
        isPinned?: boolean;
        isLocked?: boolean;
        fontSize?: 'sm' | 'base' | 'lg' | 'xl';
        showTranslation?: boolean;
        position?: { x: number; y: number };
      }>(STORAGE_KEY);

      if (saved) {
        setStore({
          opacity: saved.opacity ?? 0.85,
          isPinned: saved.isPinned ?? true,
          isLocked: saved.isLocked ?? false,
          fontSize: saved.fontSize ?? 'base',
          showTranslation: saved.showTranslation ?? true,
          position: saved.position ?? null,
        });
      }
    } catch (e) {
      console.warn('Failed to load floating lyric settings:', e);
    }
  },

  toggleOpen: (open) => {
    const next = open !== undefined ? open : !getStore().isOpen;
    setStore({ isOpen: next });
  },

  setOpacity: (opacity) => {
    // Background only: 0 leaves just the lyric text floating.
    const clamped = Math.max(0, Math.min(1.0, opacity));
    setStore({ opacity: clamped });
    saveSettings(getStore());

  },

  togglePinned: () => {
    const next = !getStore().isPinned;
    setStore({ isPinned: next });
    saveSettings(getStore());

  },

  toggleLocked: () => {
    const next = !getStore().isLocked;
    setStore({ isLocked: next });
    saveSettings(getStore());
  },

  setFontSize: (fontSize) => {
    setStore({ fontSize });
    saveSettings(getStore());
  },

  toggleTranslation: () => {
    const next = !getStore().showTranslation;
    setStore({ showTranslation: next });
    saveSettings(getStore());
  },

  setPosition: (position) => {
    setStore({ position });
    saveSettings(getStore());
  },

  setExternalWindowOpen: (isExternalWindowOpen) => {
    setStore({ isExternalWindowOpen });
  },

  toggleExternalWindow: async () => {
    if (window.electronAPI?.toggleDesktopLyricWindow) {
      const next = !getStore().isExternalWindowOpen;
      try {
        const isExternalWindowOpen = await window.electronAPI.toggleDesktopLyricWindow(next);
        setStore({ isExternalWindowOpen, isOpen: false });
      } catch (error) {
        console.warn('Could not toggle desktop lyrics:', error);
      }
    } else {
      // In web mode, toggle in-app floating lyric bar
      getStore().toggleOpen();
    }
  },
}));

function saveSettings(state: FloatingLyricState) {
  set(STORAGE_KEY, {
    opacity: state.opacity,
    isPinned: state.isPinned,
    isLocked: state.isLocked,
    fontSize: state.fontSize,
    showTranslation: state.showTranslation,
    position: state.position,
  }).catch((e) => console.warn('Could not save floating lyric settings:', e));
}
