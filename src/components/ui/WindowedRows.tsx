import { useLayoutEffect, useRef, useState, type Key, type ReactNode } from 'react';

export function WindowedRows({ count, height, renderRow, getRowKey }: {
  count: number;
  height: number;
  renderRow: (index: number) => ReactNode;
  getRowKey?: (index: number) => Key;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ start: 0, end: 20 });
  useLayoutEffect(() => {
    const list = ref.current!;
    let scroller = list.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    if (!scroller) return;
    const viewport = scroller;
    const update = () => {
      const top = viewport.getBoundingClientRect().top - list.getBoundingClientRect().top;
      const start = Math.max(0, Math.min(count, Math.floor(top / height) - 8));
      const end = Math.max(start, Math.min(count, Math.ceil((top + viewport.clientHeight) / height) + 8));
      setRange((old) => old.start === start && old.end === end ? old : { start, end });
    };
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(list);
    if (list.parentElement) observer.observe(list.parentElement);
    viewport.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', update);
    };
  }, [count, height]);
  const start = Math.min(count, range.start);
  const end = Math.min(count, range.end);
  return (
    <div ref={ref} className="relative shrink-0 [overflow-anchor:none]" style={{ height: count * height }}>
      <div style={{ transform: `translateY(${start * height}px)` }}>
        {Array.from({ length: end - start }, (_, index) => (
          <div key={getRowKey?.(start + index) ?? start + index} style={{ height }}>{renderRow(start + index)}</div>
        ))}
      </div>
    </div>
  );
}
