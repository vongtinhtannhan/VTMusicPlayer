import { create } from 'zustand';
import { get, set } from 'idb-keyval';
import { audioEngine } from '../services/audioEngine';
import { PEQ_LIMITS, peakGainDb, sanitizeBand, type PeqBand } from '../services/peq/biquad';
import { exportApo, parseApo, presetNameFromFile } from '../services/peq/apo';
import { AutoEqClient, type AutoEqEntry } from '../services/peq/autoeq';

export interface PeqPreset {
  preamp: number;
  bands: PeqBand[];
}

export type ImportOutcome =
  | { status: 'imported'; name: string; warnings: string[] }
  | { status: 'exists'; name: string };

interface PeqState {
  enabled: boolean;
  preamp: number;
  bands: PeqBand[];
  /** Preset the current bands came from; null once edited. */
  presetName: string | null;
  presets: Record<string, PeqPreset>;

  initPeq: () => Promise<void>;
  toggleEnabled: () => void;
  setPreamp: (db: number) => void;
  autoPreamp: () => void;
  updateBand: (index: number, patch: Partial<PeqBand>) => void;
  addBand: () => void;
  removeBand: (index: number) => void;
  clearBands: () => void;
  loadPreset: (name: string) => void;
  savePreset: (name: string) => void;
  deletePreset: (name: string) => void;
  importApoText: (text: string, fileName: string, overwrite?: boolean) => ImportOutcome;
  exportApoText: () => string;
  searchAutoEq: (query: string) => Promise<AutoEqEntry[]>;
  applyAutoEq: (entry: AutoEqEntry, overwrite?: boolean) => Promise<ImportOutcome>;
}

const STORAGE_KEY = 'vt_music_peq';
const AUTOEQ_INDEX_KEY = 'vt_autoeq_index';

const autoEq = new AutoEqClient({
  load: () => get<{ text: string; fetchedAt: number }>(AUTOEQ_INDEX_KEY),
  save: (value) => set(AUTOEQ_INDEX_KEY, value),
});

const clampPreamp = (db: number) =>
  Math.max(PEQ_LIMITS.preamp[0], Math.min(PEQ_LIMITS.preamp[1], Number.isFinite(db) ? db : 0));

/** Name for an AutoEQ preset: the headphone, plus who measured it. */
export const autoEqPresetName = (entry: AutoEqEntry) =>
  `${entry.name} (${entry.source}${entry.rig ? `, ${entry.rig}` : ''})`;

export const usePeqStore = create<PeqState>((setStore, getStore) => {
  const apply = () => {
    const { enabled, preamp, bands } = getStore();
    audioEngine.setParametricEq(enabled, preamp, bands);
    const { presets, presetName } = getStore();
    set(STORAGE_KEY, { enabled, preamp, bands, presetName, presets })
      .catch((err) => console.warn('Could not save parametric EQ:', err));
  };
  const edit = (patch: Partial<PeqState>) => {
    setStore({ ...patch, presetName: null });
    apply();
  };
  const adopt = (name: string, preset: PeqPreset, extra: Partial<PeqState> = {}) => {
    setStore({ ...extra, preamp: preset.preamp, bands: preset.bands.map((band) => ({ ...band })), presetName: name, enabled: true });
    apply();
  };
  const importAs = (text: string, name: string, overwrite: boolean): ImportOutcome => {
    // Parse first: a file that is not a parametric EQ throws and changes nothing.
    const parsed = parseApo(text);
    if (!overwrite && getStore().presets[name]) return { status: 'exists', name };
    const preset = { preamp: parsed.preamp, bands: parsed.bands };
    adopt(name, preset, { presets: { ...getStore().presets, [name]: preset } });
    return { status: 'imported', name, warnings: parsed.warnings };
  };

  return {
    enabled: false,
    preamp: 0,
    bands: [],
    presetName: null,
    presets: {},

    initPeq: async () => {
      try {
        const saved = await get<Partial<PeqState>>(STORAGE_KEY);
        if (saved) {
          const presets: Record<string, PeqPreset> = {};
          for (const [name, preset] of Object.entries(saved.presets ?? {})) {
            presets[name] = { preamp: clampPreamp(preset.preamp), bands: (preset.bands ?? []).slice(0, PEQ_LIMITS.maxBands).map(sanitizeBand) };
          }
          setStore({
            enabled: saved.enabled === true,
            preamp: clampPreamp(saved.preamp ?? 0),
            bands: (saved.bands ?? []).slice(0, PEQ_LIMITS.maxBands).map(sanitizeBand),
            presetName: typeof saved.presetName === 'string' ? saved.presetName : null,
            presets,
          });
        }
      } catch (err) {
        console.warn('Failed to load parametric EQ:', err);
      }
      const { enabled, preamp, bands } = getStore();
      audioEngine.setParametricEq(enabled, preamp, bands);
    },

    toggleEnabled: () => {
      setStore({ enabled: !getStore().enabled });
      apply();
    },

    setPreamp: (db) => edit({ preamp: clampPreamp(db) }),

    /** Lower the preamp just enough that no frequency is boosted past 0 dB (no clipping). */
    autoPreamp: () => {
      const boost = peakGainDb(getStore().bands, 0);
      edit({ preamp: clampPreamp(-Math.max(0, Math.ceil(boost * 10) / 10)) });
    },

    updateBand: (index, patch) => {
      const bands = getStore().bands.slice();
      if (!bands[index]) return;
      bands[index] = sanitizeBand({ ...bands[index], ...patch });
      edit({ bands });
    },

    addBand: () => {
      const { bands } = getStore();
      if (bands.length >= PEQ_LIMITS.maxBands) return;
      edit({ bands: [...bands, sanitizeBand({ type: 'peak', freq: 1000, gain: 0, q: 1 })] });
    },

    removeBand: (index) => edit({ bands: getStore().bands.filter((_, i) => i !== index) }),

    clearBands: () => edit({ bands: [], preamp: 0 }),

    loadPreset: (name) => {
      const preset = getStore().presets[name];
      if (preset) adopt(name, preset);
    },

    savePreset: (name) => {
      const trimmed = name.trim().slice(0, 120);
      if (!trimmed) return;
      const { preamp, bands, presets } = getStore();
      setStore({ presets: { ...presets, [trimmed]: { preamp, bands: bands.map((band) => ({ ...band })) } }, presetName: trimmed });
      apply();
    },

    deletePreset: (name) => {
      const presets = { ...getStore().presets };
      delete presets[name];
      setStore({ presets, presetName: getStore().presetName === name ? null : getStore().presetName });
      apply();
    },

    importApoText: (text, fileName, overwrite = false) => importAs(text, presetNameFromFile(fileName), overwrite),

    exportApoText: () => exportApo(getStore().preamp, getStore().bands),

    searchAutoEq: (query) => autoEq.search(query),

    applyAutoEq: async (entry, overwrite = false) => {
      const name = autoEqPresetName(entry);
      if (!overwrite && getStore().presets[name]) return { status: 'exists', name };
      return importAs(await autoEq.parametricEq(entry), name, true);
    },
  };
});
