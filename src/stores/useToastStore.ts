import { create } from 'zustand';

export interface Toast {
  id: number;
  title: string;
  message: string;
  tone: 'error' | 'info';
  /** How long the toast stays up before closing itself (ms). */
  duration: number;
}

interface ToastState {
  toasts: Toast[];
  show: (toast: Omit<Toast, 'id' | 'duration' | 'tone'> & Partial<Pick<Toast, 'duration' | 'tone'>>) => number;
  dismiss: (id: number) => void;
}

const MAX_TOASTS = 4;
let nextId = 1;

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  show: (toast) => {
    const id = nextId++;
    const entry: Toast = { tone: 'info', duration: 10_000, ...toast, id };
    set((state) => ({ toasts: [...state.toasts, entry].slice(-MAX_TOASTS) }));
    return id;
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
