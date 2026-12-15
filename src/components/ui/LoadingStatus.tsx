import { Loader2 } from 'lucide-react';

export interface LoadingTask {
  label: string;
  progress?: { current: number; total: number };
}

export function LoadingStatus({ label, progress }: LoadingTask) {
  const measured = progress && progress.total > 0;
  return (
    <div className="min-w-0 space-y-1.5">
      <div role="status" className="flex items-center gap-2">
        <Loader2 size={15} aria-hidden="true" className="shrink-0 text-rose-400 motion-safe:animate-spin" />
        <span>{label}</span>
        {measured && <span aria-hidden="true" className="ml-auto shrink-0 tabular-nums text-zinc-400">
          {Math.round(100 * Math.min(1, Math.max(0, progress.current / progress.total)))}%
        </span>}
      </div>
      {measured && <progress aria-label={label} max={progress.total} value={progress.current}
        className="block h-1.5 w-full accent-rose-500" />}
    </div>
  );
}

export function LoadingFallback({ label, inline = false }: { label: string; inline?: boolean }) {
  return (
    <div className={inline
      ? 'grid h-full min-h-16 place-content-center px-4 text-sm text-zinc-200'
      : 'pointer-events-none fixed inset-0 z-[100] grid place-content-center px-4 text-sm text-zinc-200'}>
      <div className="rounded-xl border border-white/10 bg-zinc-950/95 px-4 py-3 shadow-lg">
        <LoadingStatus label={label} />
      </div>
    </div>
  );
}
