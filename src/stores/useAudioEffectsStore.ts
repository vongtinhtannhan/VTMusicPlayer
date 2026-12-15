import { create } from 'zustand';
import { get, set } from 'idb-keyval';
import { audioEngine } from '../services/audioEngine';
import type { LoudnessMode } from '../services/loudnessService';

export const LOUDNESS_TARGETS = [-14, -16, -18] as const;

interface AudioEffectsState {
  // Tube Amp Warmth
  isTubeWarmthEnabled: boolean;
  tubeDrive: number; // 0 to 100

  // 3D Spatial Audio
  isSpatialAudioEnabled: boolean;
  spatialWidth: number; // 0 to 100

  // Volume levelling (ReplayGain tags / EBU R128 measurement) + peak limiter
  isLoudnessNormalizationEnabled: boolean;
  loudnessMode: LoudnessMode;
  loudnessTarget: number; // LUFS

  initAudioEffects: () => Promise<void>;
  toggleTubeWarmth: () => void;
  setTubeDrive: (drive: number) => void;
  toggleSpatialAudio: () => void;
  setSpatialWidth: (width: number) => void;
  toggleLoudnessNormalization: () => void;
  setLoudnessMode: (mode: LoudnessMode) => void;
  setLoudnessTarget: (lufs: number) => void;
}

const STORAGE_KEY_EFFECTS = 'vt_music_audio_effects';

export const useAudioEffectsStore = create<AudioEffectsState>((setStore, getStore) => ({
  isTubeWarmthEnabled: false,
  tubeDrive: 35, // default pleasant warmth

  isSpatialAudioEnabled: false,
  spatialWidth: 50, // default 50% stereo widening

  isLoudnessNormalizationEnabled: true, // on by default for consistent volume
  loudnessMode: 'track',
  loudnessTarget: -14,

  initAudioEffects: async () => {
    try {
      const saved = await get<{
        isTubeWarmthEnabled?: boolean;
        tubeDrive?: number;
        isSpatialAudioEnabled?: boolean;
        spatialWidth?: number;
        isLoudnessNormalizationEnabled?: boolean;
        loudnessMode?: LoudnessMode;
        loudnessTarget?: number;
      }>(STORAGE_KEY_EFFECTS);

      if (saved) {
        setStore({
          isTubeWarmthEnabled: saved.isTubeWarmthEnabled ?? false,
          tubeDrive: saved.tubeDrive ?? 35,
          isSpatialAudioEnabled: saved.isSpatialAudioEnabled ?? false,
          spatialWidth: saved.spatialWidth ?? 50,
          isLoudnessNormalizationEnabled: saved.isLoudnessNormalizationEnabled ?? true,
          loudnessMode: saved.loudnessMode === 'album' ? 'album' : 'track',
          loudnessTarget: (LOUDNESS_TARGETS as readonly number[]).includes(saved.loudnessTarget ?? NaN)
            ? saved.loudnessTarget! : -14,
        });

        // Apply to audio engine
        audioEngine.setTubeWarmth(saved.isTubeWarmthEnabled ?? false, saved.tubeDrive ?? 35);
        audioEngine.setSpatialAudio(saved.isSpatialAudioEnabled ?? false, saved.spatialWidth ?? 50);
        audioEngine.setLoudnessNormalization(saved.isLoudnessNormalizationEnabled ?? true);
      } else {
        audioEngine.setLoudnessNormalization(true);
      }
    } catch (e) {
      console.warn('Failed to load audio effects settings:', e);
    }
  },

  toggleTubeWarmth: () => {
    const next = !getStore().isTubeWarmthEnabled;
    setStore({ isTubeWarmthEnabled: next });
    audioEngine.setTubeWarmth(next, getStore().tubeDrive);
    saveSettings(getStore());
  },

  setTubeDrive: (drive) => {
    const clamped = Math.max(0, Math.min(100, drive));
    setStore({ tubeDrive: clamped });
    audioEngine.setTubeWarmth(getStore().isTubeWarmthEnabled, clamped);
    saveSettings(getStore());
  },

  toggleSpatialAudio: () => {
    const next = !getStore().isSpatialAudioEnabled;
    setStore({ isSpatialAudioEnabled: next });
    audioEngine.setSpatialAudio(next, getStore().spatialWidth);
    saveSettings(getStore());
  },

  setSpatialWidth: (width) => {
    const clamped = Math.max(0, Math.min(100, width));
    setStore({ spatialWidth: clamped });
    audioEngine.setSpatialAudio(getStore().isSpatialAudioEnabled, clamped);
    saveSettings(getStore());
  },

  toggleLoudnessNormalization: () => {
    const next = !getStore().isLoudnessNormalizationEnabled;
    setStore({ isLoudnessNormalizationEnabled: next });
    audioEngine.setLoudnessNormalization(next);
    saveSettings(getStore());
  },

  setLoudnessMode: (mode) => {
    setStore({ loudnessMode: mode });
    saveSettings(getStore());
  },

  setLoudnessTarget: (lufs) => {
    if (!(LOUDNESS_TARGETS as readonly number[]).includes(lufs)) return;
    setStore({ loudnessTarget: lufs });
    saveSettings(getStore());
  },
}));

function saveSettings(state: AudioEffectsState) {
  set(STORAGE_KEY_EFFECTS, {
    isTubeWarmthEnabled: state.isTubeWarmthEnabled,
    tubeDrive: state.tubeDrive,
    isSpatialAudioEnabled: state.isSpatialAudioEnabled,
    spatialWidth: state.spatialWidth,
    isLoudnessNormalizationEnabled: state.isLoudnessNormalizationEnabled,
    loudnessMode: state.loudnessMode,
    loudnessTarget: state.loudnessTarget,
  }).catch((e) => console.warn('Could not save audio effects settings:', e));
}
