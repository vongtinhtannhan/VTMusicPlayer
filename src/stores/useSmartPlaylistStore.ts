import { create } from 'zustand';
import { CUSTOM_SMART_PREFIX, sanitizeSmartPlaylists, type CustomSmartPlaylist } from '../services/smartRules';

export const SMART_STORAGE_KEY = 'vt_music_custom_smart_playlists';

function read(): CustomSmartPlaylist[] {
  try {
    const raw = localStorage.getItem(SMART_STORAGE_KEY);
    return raw ? sanitizeSmartPlaylists(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function write(items: CustomSmartPlaylist[]): void {
  try {
    localStorage.setItem(SMART_STORAGE_KEY, JSON.stringify(items));
  } catch {
    /* best effort */
  }
}

interface SmartPlaylistState {
  items: CustomSmartPlaylist[];
  save: (draft: Omit<CustomSmartPlaylist, 'id' | 'createdAt'> & { id?: string }) => CustomSmartPlaylist;
  remove: (id: string) => void;
  replaceAll: (items: CustomSmartPlaylist[]) => void;
}

export const useSmartPlaylistStore = create<SmartPlaylistState>((set, get) => ({
  items: read(),
  save: (draft) => {
    const existing = draft.id ? get().items.find((item) => item.id === draft.id) : undefined;
    const next: CustomSmartPlaylist = {
      ...draft,
      id: existing?.id ?? `${CUSTOM_SMART_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name: draft.name.trim() || 'Smart playlist',
      createdAt: existing?.createdAt ?? Date.now(),
    };
    const items = existing ? get().items.map((item) => (item.id === next.id ? next : item)) : [...get().items, next];
    write(items);
    set({ items });
    return next;
  },
  remove: (id) => {
    const items = get().items.filter((item) => item.id !== id);
    write(items);
    set({ items });
  },
  replaceAll: (items) => {
    const clean = sanitizeSmartPlaylists(items);
    write(clean);
    set({ items: clean });
  },
}));
