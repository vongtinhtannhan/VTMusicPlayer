import { create } from 'zustand';

export interface Toast {
  id: number;
  title: string;
  message: string;
  tone: 'error' | 'info';
  /** How long the toast stays up before closing itself (ms). */
  duration: number;
  /** Optional button; pressing it runs the action and closes the toast. */
  action?: { label: string; run: () => void };
}

interface ToastState {
  toasts: Toast[];
  show: (toast: Omit<Toast, 'id' | 'duration' | 'tone'> & Partial<Pick<Toast, 'duration' | 'tone'>>) => number;
  dismiss: (id: number) => void;
}

const UNDO_MS = 8000;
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

/** Báo một thao tác xóa vừa xong, kèm nút "Hoàn tác". */
export function offerUndo(title: string, message: string, undo: () => Promise<void>): void {
  const { show } = useToastStore.getState();
  show({
    title,
    message,
    duration: UNDO_MS,
    action: {
      label: 'Hoàn tác',
      run: () => void undo().catch(() => show({ tone: 'error', title: 'Không hoàn tác được', message: 'Hãy thêm lại bài hoặc playlist này.' })),
    },
  });
}
