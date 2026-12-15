import { useEffect, useState, type RefObject } from 'react';

/**
 * Windowing for a fixed-row-height list inside a scroll container.
 * Returns the [start, end) row range to render (visible rows plus overscan).
 */
export function useVirtualRange(
  scrollRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLElement | null>,
  count: number,
  rowHeight: number,
  overscan = 8,
  enabled = true,
  layoutKey?: unknown,
): { start: number; end: number } {
  const [range, setRange] = useState({ start: 0, end: Math.min(count, 32) });

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!enabled || !scroller) return;
    let frame = 0;

    const update = () => {
      frame = 0;
      const list = listRef.current;
      if (!list) return;
      const top = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      const first = Math.max(0, Math.min(Math.max(0, count - 1), Math.floor((scroller.scrollTop - top) / rowHeight)));
      const visible = Math.ceil(scroller.clientHeight / rowHeight);
      const start = Math.max(0, first - overscan);
      const end = Math.min(count, first + visible + overscan);
      setRange((current) => (current.start === start && current.end === end ? current : { start, end }));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    scroller.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    observer?.observe(scroller);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
    };
  }, [scrollRef, listRef, count, rowHeight, overscan, enabled, layoutKey]);

  return { start: Math.min(range.start, Math.max(0, count - 1)), end: Math.min(count, range.end) };
}
