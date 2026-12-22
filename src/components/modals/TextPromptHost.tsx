import React, { useEffect, useRef, useState } from 'react';
import { usePromptStore, type TextPrompt } from '../../stores/usePromptStore';

function TextPromptDialog({ request }: { request: TextPrompt }) {
  const answer = usePromptStore((s) => s.answer);
  const [value, setValue] = useState(request.initial ?? '');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const previous = document.activeElement;
    input.current?.focus();
    input.current?.select();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);

  return (
    <div
      role="dialog" aria-modal="true" aria-label={request.title} tabIndex={-1}
      className="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-200"
      onMouseDown={(e) => { if (e.target === e.currentTarget) answer(null); }}
      onKeyDown={(e) => {
        // Esc chỉ đóng hộp này, không đóng bảng đang mở phía dưới.
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); answer(null); }
      }}
    >
      <form
        onSubmit={(e) => { e.preventDefault(); if (value.trim()) answer(value); }}
        className="w-full max-w-sm space-y-4 rounded-3xl border border-white/10 bg-zinc-950 p-5 shadow-2xl"
      >
        <h3 className="text-sm font-bold text-white">{request.title}</h3>
        <input
          ref={input}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={120}
          placeholder={request.placeholder}
          aria-label={request.title}
          className="w-full rounded-xl border border-white/10 bg-zinc-900 px-3 py-2 text-sm text-white focus:border-rose-500/50 focus:outline-none"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => answer(null)} className="rounded-xl bg-white/10 px-4 py-2 text-xs text-white transition-colors hover:bg-white/15">Hủy</button>
          <button type="submit" disabled={!value.trim()} className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-400 disabled:opacity-40">
            {request.confirmLabel ?? 'Tạo'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Hiện hộp nhập chữ mà `askText()` yêu cầu, phía trên mọi bảng khác. */
export const TextPromptHost: React.FC = () => {
  const request = usePromptStore((s) => s.request);
  return request && <TextPromptDialog request={request} />;
};
