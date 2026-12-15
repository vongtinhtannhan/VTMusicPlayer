import { create } from 'zustand';
import type { RadioStation } from '../types';

export const DEFAULT_STATIONS: RadioStation[] = [
  {
    id: 'radio_lofi',
    name: 'Lofi Girl - Chill Beats',
    genre: 'Lofi / Study / Chill',
    url: 'https://streams.ilovemusic.de/iloveradio17.mp3',
    coverUrl: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?w=400&q=80',
    description: 'Những giai điệu lofi nhẹ nhàng thư giãn học tập và làm việc.',
  },
  {
    id: 'radio_jazz',
    name: 'Smooth Jazz 24/7',
    genre: 'Jazz / Blues',
    url: 'https://us4.internet-radio.com/proxy/wsjf?mp=/stream',
    coverUrl: 'https://images.unsplash.com/photo-1511192336575-5a79af67a629?w=400&q=80',
    description: 'Âm hưởng Jazz cổ điển và êm dịu suốt ngày đêm.',
  },
  {
    id: 'radio_edm',
    name: 'Dance & EDM Festival',
    genre: 'EDM / Dance',
    url: 'https://streams.ilovemusic.de/iloveradio2.mp3',
    coverUrl: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=400&q=80',
    description: 'Năng lượng bùng nổ với các bản hit EDM sôi động nhất thế giới.',
  },
  {
    id: 'radio_pop',
    name: 'Global Top Hits Radio',
    genre: 'Pop / Top 40',
    url: 'https://streams.ilovemusic.de/iloveradio1.mp3',
    coverUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=400&q=80',
    description: 'Các ca khúc thịnh hành hàng đầu trên các bảng xếp hạng âm nhạc quốc tế.',
  },
  {
    id: 'radio_soma_metal',
    name: 'SomaFM - Metal Detector',
    genre: 'Metal',
    url: 'https://ice1.somafm.com/metal-128-mp3',
    coverUrl: 'https://images.unsplash.com/photo-1498038432885-c6f3f1b912ee?w=400&q=80',
    description: 'Metal, từ cổ điển đến hiện đại, không quảng cáo.',
  },
  {
    id: 'radio_soma_groove',
    name: 'SomaFM - Groove Salad',
    genre: 'Chill / Ambient',
    url: 'https://ice1.somafm.com/groovesalad-128-mp3',
    coverUrl: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?w=400&q=80',
    description: 'Downtempo và ambient thư giãn, một trong những đài lâu đời nhất.',
  },
  {
    id: 'radio_paradise',
    name: 'Radio Paradise',
    genre: 'Rock / Indie / Eclectic',
    url: 'https://stream.radioparadise.com/mp3-128',
    coverUrl: 'https://images.unsplash.com/photo-1459749411175-04bf5292ceea?w=400&q=80',
    description: 'Tuyển chọn đa phong cách do con người biên tập, không quảng cáo.',
  },
  {
    id: 'radio_kexp',
    name: 'KEXP 90.3 Seattle',
    genre: 'Indie / Alternative',
    url: 'https://kexp.streamguys1.com/kexp128.mp3',
    coverUrl: 'https://images.unsplash.com/photo-1501386761578-eac5c94b800a?w=400&q=80',
    description: 'Đài độc lập nổi tiếng với nhạc indie, alternative và thế giới.',
  },
];

const DEFAULT_IDS = new Set(DEFAULT_STATIONS.map(({ id }) => id));
const STORAGE_KEY = 'vt_music_radio_stations';
const META_KEY = 'vt_music_radio_meta';
const RECENT_LIMIT = 8;

interface RadioMeta {
  removedDefaults: string[];
  favorites: string[];
  recent: string[];
}

interface RadioState extends RadioMeta {
  /** Stations the user added. Built-in ones come from DEFAULT_STATIONS. */
  custom: RadioStation[];
  addStation: (station: Omit<RadioStation, 'id'>) => RadioStation;
  updateStation: (id: string, changes: Partial<Omit<RadioStation, 'id'>>) => void;
  removeStation: (id: string) => void;
  restoreDefaults: () => void;
  toggleFavorite: (id: string) => void;
  markPlayed: (id: string) => void;
}

function readCustom(): RadioStation[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as RadioStation[] | null;
    // Older versions stored the whole list, built-in stations included.
    // 'radio_rock' pointed at a closed service (Radionomy) and was dropped from the built-ins.
    return Array.isArray(saved)
      ? saved.filter((station) => station?.id && !DEFAULT_IDS.has(station.id) && station.id !== 'radio_rock')
      : [];
  } catch {
    return [];
  }
}

function readMeta(): RadioMeta {
  try {
    const meta = JSON.parse(localStorage.getItem(META_KEY) || 'null') as Partial<RadioMeta> | null;
    return {
      removedDefaults: meta?.removedDefaults ?? [],
      favorites: meta?.favorites ?? [],
      recent: meta?.recent ?? [],
    };
  } catch {
    return { removedDefaults: [], favorites: [], recent: [] };
  }
}

/** Old installs saved the built-in list: carry over which built-ins the user had deleted. */
function migrateRemovedDefaults(meta: RadioMeta): RadioMeta {
  try {
    if (localStorage.getItem(META_KEY) !== null) return meta;
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as RadioStation[] | null;
    if (!Array.isArray(saved)) return meta;
    const savedIds = new Set(saved.map(({ id }) => id));
    return { ...meta, removedDefaults: ['radio_lofi', 'radio_jazz', 'radio_edm', 'radio_pop'].filter((id) => !savedIds.has(id)) };
  } catch {
    return meta;
  }
}

function persist(custom: RadioStation[], meta: RadioMeta): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(custom));
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch (error) {
    console.warn('Failed to save radio stations:', error);
  }
}

const initialMeta = migrateRemovedDefaults(readMeta());

export const useRadioStore = create<RadioState>((set, get) => {
  const save = (patch: Partial<RadioState>) => {
    set(patch);
    const { custom, removedDefaults, favorites, recent } = get();
    persist(custom, { removedDefaults, favorites, recent });
  };

  return {
    custom: readCustom(),
    ...initialMeta,

    addStation: (station) => {
      const created: RadioStation = { ...station, id: `custom_radio_${Date.now()}` };
      save({ custom: [...get().custom, created] });
      return created;
    },
    updateStation: (id, changes) =>
      save({ custom: get().custom.map((station) => (station.id === id ? { ...station, ...changes } : station)) }),
    removeStation: (id) => {
      const { custom, removedDefaults, favorites, recent } = get();
      save({
        custom: custom.filter((station) => station.id !== id),
        removedDefaults: DEFAULT_IDS.has(id) && !removedDefaults.includes(id) ? [...removedDefaults, id] : removedDefaults,
        favorites: favorites.filter((fav) => fav !== id),
        recent: recent.filter((item) => item !== id),
      });
    },
    restoreDefaults: () => save({ removedDefaults: [] }),
    toggleFavorite: (id) => {
      const { favorites } = get();
      save({ favorites: favorites.includes(id) ? favorites.filter((fav) => fav !== id) : [...favorites, id] });
    },
    markPlayed: (id) => save({ recent: [id, ...get().recent.filter((item) => item !== id)].slice(0, RECENT_LIMIT) }),
  };
});

export function isBuiltInStation(id: string): boolean {
  return DEFAULT_IDS.has(id);
}

/** Built-in stations the user has not removed, then the user's own. */
export function listStations(custom: RadioStation[], removedDefaults: string[]): RadioStation[] {
  return [...DEFAULT_STATIONS.filter(({ id }) => !removedDefaults.includes(id)), ...custom];
}
