import { useEffect } from 'react';
import { AlertTriangle, Info, X } from 'lucide-react';
import { useToastStore, type Toast } from '../../stores/useToastStore';

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useToastStore((s) => s.dismiss);

  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(toast.id), toast.duration);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.duration, dismiss]);

  const isError = toast.tone === 'error';
  const Icon = isError ? AlertTriangle : Info;
  return (
    <div
      role={isError ? 'alert' : 'status'}
      style={{ animation: 'vt-toast-in 220ms cubic-bezier(.2,.8,.2,1)' }}
      className={`vt-toast pointer-events-auto relative flex w-80 max-w-[calc(100vw-2rem)] items-start gap-3 overflow-hidden rounded-2xl border p-3.5 pr-9 shadow-2xl shadow-black/50 backdrop-blur-xl ${
        isError ? 'border-rose-500/30 bg-zinc-950/95' : 'border-white/10 bg-zinc-950/95'
      }`}
    >
      <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-full ${isError ? 'bg-rose-500/15 text-rose-400' : 'bg-indigo-500/15 text-indigo-300'}`}>
        <Icon size={16} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-white break-words">{toast.title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-zinc-400 break-words">{toast.message}</p>
      </div>
      <button
        type="button"
        onClick={() => dismiss(toast.id)}
        className="absolute right-2 top-2 rounded-full p-1 text-zinc-500 transition-colors hover:bg-white/10 hover:text-white"
        aria-label="Đóng thông báo"
        title="Đóng"
      >
        <X size={14} />
      </button>
      {/* Time left before the toast closes itself. */}
      <span
        aria-hidden
        className={`absolute bottom-0 left-0 h-0.5 origin-left ${isError ? 'bg-rose-500/70' : 'bg-indigo-400/70'}`}
        style={{ width: '100%', animation: `vt-toast-timer ${toast.duration}ms linear forwards` }}
      />
    </div>
  );
}

/** Notifications in the top-right corner of the window, above every view and overlay. */
export function ToastHost() {
  const toasts = useToastStore((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-4 top-4 z-[200] flex flex-col items-end gap-2">
      <style>{'@keyframes vt-toast-timer { from { transform: scaleX(1); } to { transform: scaleX(0); } }' +
        '@keyframes vt-toast-in { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: none; } }' +
        '@media (prefers-reduced-motion: reduce) { .vt-toast { animation: none !important; } }'}</style>
      {toasts.map((toast) => <ToastItem key={toast.id} toast={toast} />)}
    </div>
  );
}
