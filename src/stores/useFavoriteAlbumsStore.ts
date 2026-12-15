import { create } from 'zustand';
import { albumKey, displayAlbum } from '../utils/libraryGroups';

/** One favourite album, keyed by `albumKey` so it follows the album grouping in the library. */
export interface FavoriteAlbum {
  key: string;
  album: string;
  addedAt: number;
}

interface FavoriteAlbumsState {
  favorites: FavoriteAlbum[];
  isFavorite: (album: string) => boolean;
  toggleFavorite: (album: string) => void;
}

const STORAGE_KEY = 'vt_music_favorite_albums';

function readFavorites(): FavoriteAlbum[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as FavoriteAlbum[] | null;
    if (!Array.isArray(saved)) return [];
    return saved.filter((item) => typeof item?.key === 'string' && typeof item.album === 'string' && Number.isFinite(item.addedAt));
  } catch {
    return [];
  }
}

function persist(favorites: FavoriteAlbum[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(favorites));
  } catch (error) {
    console.warn('Failed to save favourite albums:', error);
  }
}

export const useFavoriteAlbumsStore = create<FavoriteAlbumsState>((set, get) => ({
  favorites: readFavorites(),
  isFavorite: (album) => {
    const key = albumKey(album);
    return get().favorites.some((item) => item.key === key);
  },
  toggleFavorite: (album) => {
    const key = albumKey(album);
    const { favorites } = get();
    const next = favorites.some((item) => item.key === key)
      ? favorites.filter((item) => item.key !== key)
      : [...favorites, { key, album: displayAlbum(album), addedAt: Date.now() }];
    set({ favorites: next });
    persist(next);
  },
}));
