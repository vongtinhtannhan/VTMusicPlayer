import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { scrollIntoContainer } from '../../utils/scrollIntoContainer';

const PAGE_SIZE = 60;

/** Page numbers to show around `current` (0-based), with null marking a gap. */
function pageWindow(current: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i);
  const start = Math.max(1, Math.min(current - 1, pages - 4));
  const end = Math.min(pages - 2, Math.max(current + 1, 3));
  const middle = Array.from({ length: end - start + 1 }, (_, i) => start + i);
  return [0, ...(start > 1 ? [null] : []), ...middle, ...(end < pages - 2 ? [null] : []), pages - 1];
}

/**
 * True when the grid is what the user is looking at: mounted and not covered by an overlay
 * (Now Playing, lyrics, visualizer, queue…), which stay on top of the still-mounted view.
 */
function isGridOnTop(grid: HTMLElement | null): boolean {
  if (!grid?.isConnected) return false;
  const rect = grid.getBoundingClientRect();
  const left = Math.max(0, rect.left);
  const right = Math.min(window.innerWidth, rect.right);
  const top = Math.max(0, rect.top);
  const bottom = Math.min(window.innerHeight, rect.bottom);
  if (right <= left || bottom <= top) return false;
  const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
  return !!hit && grid.contains(hit);
}

function Pager({ current, pages, total, onChange }: {
  current: number;
  pages: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const iconButton = 'grid size-8 place-items-center rounded-full border border-white/10 bg-zinc-900/60 text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white disabled:pointer-events-none disabled:opacity-30';
  const from = current * PAGE_SIZE + 1;
  const to = Math.min(total, (current + 1) * PAGE_SIZE);
  return (
    <nav aria-label="Chuyển trang" className="flex flex-wrap items-center justify-between gap-3 text-xs">
      <span className="text-zinc-400">
        {from}–{to} / {total} • Trang {current + 1}/{pages}
      </span>
      <div className="flex items-center gap-1.5">
        <button type="button" className={iconButton} disabled={current === 0} onClick={() => onChange(0)} title="Trang đầu (Shift + PageUp)" aria-label="Trang đầu">
          <ChevronsLeft size={15} />
        </button>
        <button type="button" className={iconButton} disabled={current === 0} onClick={() => onChange(current - 1)} title="Trang trước (← hoặc PageUp)" aria-label="Trang trước">
          <ChevronLeft size={15} />
        </button>
        {pageWindow(current, pages).map((page, index) =>
          page === null ? (
            <span key={`gap-${index}`} className="px-1 text-zinc-500">…</span>
          ) : (
            <button
              key={page}
              type="button"
              onClick={() => onChange(page)}
              aria-current={page === current ? 'page' : undefined}
              aria-label={`Trang ${page + 1}`}
              className={`h-8 min-w-8 rounded-full px-2.5 font-semibold transition-colors ${
                page === current
                  ? 'bg-gradient-to-r from-rose-500 to-indigo-500 text-white shadow-md shadow-rose-500/20'
                  : 'border border-white/10 bg-zinc-900/60 text-zinc-300 hover:bg-zinc-800 hover:text-white'
              }`}
            >
              {page + 1}
            </button>
          ),
        )}
        <button type="button" className={iconButton} disabled={current + 1 === pages} onClick={() => onChange(current + 1)} title="Trang sau (→ hoặc PageDown)" aria-label="Trang sau">
          <ChevronRight size={15} />
        </button>
        <button type="button" className={iconButton} disabled={current + 1 === pages} onClick={() => onChange(pages - 1)} title="Trang cuối (Shift + PageDown)" aria-label="Trang cuối">
          <ChevronsRight size={15} />
        </button>
      </div>
    </nav>
  );
}

/**
 * A grid shown PAGE_SIZE items at a time, with page buttons above and below.
 * Changing `resetKey` (e.g. the active filter) returns to the first page.
 */
export function PagedGrid<T>({ items, className, renderItem, resetKey }: {
  items: readonly T[];
  className: string;
  renderItem: (item: T) => ReactNode;
  resetKey?: string | number | null;
}) {
  const [page, setPage] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  const pages = Math.ceil(items.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(0, pages - 1));

  useEffect(() => setPage(0), [resetKey]);

  const changePage = (next: number) => {
    setPage(Math.max(0, Math.min(pages - 1, next)));
    scrollIntoContainer(top.current, { block: 'start' });
  };
  const changePageRef = useRef(changePage);
  changePageRef.current = changePage;
  const keyState = useRef({ current, pages });
  keyState.current = { current, pages };

  // ← / PageUp: previous page; → / PageDown: next page; Shift + PageUp / PageDown: first / last page.
  // Listens in the capture phase so plain ←/→ page the grid instead of reaching the app-wide
  // seek shortcut; Shift + ←/→ (seek 15 s) and Ctrl + ←/→ (previous / next track) pass through.
  useEffect(() => {
    if (pages <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const isArrow = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      const isPageKey = e.key === 'PageUp' || e.key === 'PageDown';
      if (!isArrow && !isPageKey) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || (isArrow && e.shiftKey)) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="slider"], [role="dialog"][aria-modal="true"]')) return;
      if (!isGridOnTop(top.current)) return;
      e.preventDefault();
      e.stopPropagation();
      const { current: page, pages: count } = keyState.current;
      const back = e.key === 'ArrowLeft' || e.key === 'PageUp';
      const next = back ? (e.shiftKey ? 0 : page - 1) : (e.shiftKey ? count - 1 : page + 1);
      if (next !== page && next >= 0 && next < count) changePageRef.current(next);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pages]);

  const pager = pages > 1 ? <Pager current={current} pages={pages} total={items.length} onChange={changePage} /> : null;

  return (
    <div ref={top} className="scroll-mt-4">
      {pager && <div className="mb-4">{pager}</div>}
      <div className={className}>
        {items.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map(renderItem)}
      </div>
      {pager && <div className="mt-6">{pager}</div>}
    </div>
  );
}
