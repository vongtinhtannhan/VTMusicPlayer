import { create } from 'zustand';

export interface TextPrompt {
  title: string;
  /** Giá trị điền sẵn, được bôi đen để gõ đè. */
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
}

interface PromptState {
  request: TextPrompt | null;
  /** Trả lời câu hỏi đang mở; null = hủy. */
  answer: (value: string | null) => void;
}

let resolvePending: ((value: string | null) => void) | null = null;

export const usePromptStore = create<PromptState>((set) => ({
  request: null,
  answer: (value) => {
    const resolve = resolvePending;
    resolvePending = null;
    set({ request: null });
    resolve?.(value?.trim() || null);
  },
}));

/**
 * Hỏi người dùng một dòng chữ bằng hộp thoại trong ứng dụng (window.prompt không có trong Electron).
 * Trả về chữ đã cắt khoảng trắng, hoặc null khi hủy hay để trống.
 */
export function askText(request: TextPrompt): Promise<string | null> {
  usePromptStore.getState().answer(null);
  return new Promise((resolve) => {
    resolvePending = resolve;
    usePromptStore.setState({ request });
  });
}
