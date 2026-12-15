import { create } from 'zustand';
import { get, set } from 'idb-keyval';
import { audioEngine, EQ_FREQUENCIES } from '../services/audioEngine';
import type { EqualizerPreset } from '../types';

export const EQ_PRESETS: EqualizerPreset[] = [
  { name: 'Mặc định (Flat)', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'Tăng cường Bass (Bass Boost)', gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
  { name: 'Giọng hát rõ nét (Vocal)', gains: [-1, -1, 0, 2, 4, 4, 3, 1, 0, -1] },
  { name: 'Nhạc Pop', gains: [-1, 1, 3, 4, 3, 0, -1, 1, 2, 3] },
  { name: 'Nhạc Rock', gains: [4, 3, 2, 0, -1, 0, 2, 3, 4, 4] },
  { name: 'Nhạc Điện tử (EDM)', gains: [5, 4, 2, 0, -2, 1, 2, 3, 5, 5] },
  { name: 'Cổ điển (Classical)', gains: [3, 2, 1, 0, 0, 0, 1, 2, 3, 3] },
  { name: 'Nhạc Jazz', gains: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3] },
];

interface EqualizerState {
  isEnabled: boolean;
  activePresetName: string;
  gains: number[];
  frequencies: number[];

  initEqualizer: () => Promise<void>;
  toggleEnabled: () => void;
  setBandGain: (bandIndex: number, gainDb: number) => void;
  selectPreset: (presetName: string) => void;
  resetEqualizer: () => void;
}

const STORAGE_KEY_EQ = 'vt_music_equalizer';

export const useEqualizerStore = create<EqualizerState>((setStore, getStore) => ({
  isEnabled: true,
  activePresetName: 'Mặc định (Flat)',
  gains: new Array(EQ_FREQUENCIES.length).fill(0),
  frequencies: EQ_FREQUENCIES,

  initEqualizer: async () => {
    try {
      const saved = await get<{ isEnabled: boolean; activePresetName: string; gains: number[] }>(
        STORAGE_KEY_EQ
      );
      if (saved && Array.isArray(saved.gains)) {
        setStore({
          isEnabled: saved.isEnabled ?? true,
          activePresetName: saved.activePresetName || 'Tùy chỉnh',
          gains: saved.gains,
        });
        audioEngine.setEqualizerEnabled(saved.isEnabled ?? true);
        audioEngine.setEqualizerGains(saved.gains);
      }
    } catch (err) {
      console.warn('Failed to load equalizer settings:', err);
    }
  },

  toggleEnabled: () => {
    const nextState = !getStore().isEnabled;
    setStore({ isEnabled: nextState });
    audioEngine.setEqualizerEnabled(nextState);
    saveSettings(getStore());
  },

  setBandGain: (bandIndex: number, gainDb: number) => {
    const newGains = [...getStore().gains];
    newGains[bandIndex] = Math.max(-12, Math.min(12, gainDb));

    setStore({ gains: newGains, activePresetName: 'Tùy chỉnh' });
    audioEngine.setEqualizerBand(bandIndex, newGains[bandIndex]);
    saveSettings(getStore());
  },

  selectPreset: (presetName: string) => {
    const preset = EQ_PRESETS.find((p) => p.name === presetName);
    if (preset) {
      setStore({
        activePresetName: preset.name,
        gains: [...preset.gains],
      });
      audioEngine.setEqualizerGains(preset.gains);
      saveSettings(getStore());
    }
  },

  resetEqualizer: () => {
    const zeroGains = new Array(EQ_FREQUENCIES.length).fill(0);
    setStore({
      activePresetName: 'Mặc định (Flat)',
      gains: zeroGains,
    });
    audioEngine.setEqualizerGains(zeroGains);
    saveSettings(getStore());
  },
}));

function saveSettings(state: EqualizerState) {
  set(STORAGE_KEY_EQ, {
    isEnabled: state.isEnabled,
    activePresetName: state.activePresetName,
    gains: state.gains,
  }).catch((err) => console.warn('Could not save equalizer settings:', err));
}
