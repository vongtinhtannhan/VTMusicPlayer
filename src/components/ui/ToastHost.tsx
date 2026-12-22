import { useEffect } from 'react';
import { AlertTriangle, Info, X } from 'lucide-react';
import { useToastStore, type Toast } from '../../stores/useToastStore';

function ToastItem({ toast, compact }: { toast: Toast; compact: boolean }) {
  // In the mini player it covers the playback buttons, so it leaves sooner.
  const duration = compact ? Math.min(toast.duration, 5000) : toast.duration;
  const dismiss = useToastStore((s) => s.dismiss);

  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(toast.id), duration);
    return () => window.clearTimeout(timer);
  }, [toast.id, duration, dismiss]);

  const isError = toast.tone === 'error';
  const Icon = isError ? AlertTriangle : Info;
  return (
    <div
      role={isError ? 'alert' : 'status'}
      style={{ animation: 'vt-toast-in 220ms cubic-bezier(.2,.8,.2,1)' }}
      className={`vt-toast pointer-events-auto relative flex items-start overflow-hidden border shadow-2xl ${
        compact ? 'w-full gap-2 rounded-xl p-2 pr-8' : 'w-80 max-w-[calc(100vw-2rem)] gap-3 rounded-2xl p-3.5 pr-9'
      } shadow-black/50 backdrop-blur-xl ${
        isError ? 'border-rose-500/30 bg-zinc-950/95' : 'border-white/10 bg-zinc-950/95'
      }`}
    >
      {!compact && <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-full ${isError ? 'bg-rose-500/15 text-rose-400' : 'bg-indigo-500/15 text-indigo-300'}`}>
        <Icon size={16} aria-hidden />
      </span>}
      <div className="min-w-0 flex-1">
        <p className={`font-semibold text-white ${compact ? 'truncate text-xs' : 'text-sm break-words'}`}>{toast.title}</p>
        <p className={`text-zinc-400 ${compact ? 'line-clamp-2 text-[10px] leading-snug' : 'mt-0.5 text-xs leading-relaxed break-words'}`} title={compact ? toast.message : undefined}>{toast.message}</p>
        {toast.action && (
          <button
            type="button"
            onClick={() => { toast.action!.run(); dismiss(toast.id); }}
            className="mt-2 rounded-lg bg-white/10 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-white/20"
          >
            {toast.action.label}
          </button>
        )}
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
        style={{ width: '100%', animation: `vt-toast-timer ${duration}ms linear forwards` }}
      />
    </div>
  );
}

/**
 * Notifications in the top-right corner of the window, above every view and overlay.
 * `compact` is for the mini player window, which only has room for the latest one.
 */
export function ToastHost({ compact = false }: { compact?: boolean }) {
  const toasts = useToastStore((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div aria-live="polite" className={`pointer-events-none fixed z-[200] flex flex-col items-end gap-2 ${compact ? 'inset-x-1 top-1' : 'right-4 top-4'}`}
      // @ts-expect-error custom app region: the mini player window is one big drag area
      style={compact ? { WebkitAppRegion: 'no-drag' } : undefined}>
      <style>{'@keyframes vt-toast-timer { from { transform: scaleX(1); } to { transform: scaleX(0); } }' +
        '@keyframes vt-toast-in { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: none; } }' +
        '@media (prefers-reduced-motion: reduce) { .vt-toast { animation: none !important; } }'}</style>
      {(compact ? toasts.slice(-1) : toasts).map((toast) => <ToastItem key={toast.id} toast={toast} compact={compact} />)}
    </div>
  );
}
