import React, { useRef, useState } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';

/**
 * State and input props for a seek bar made of an `<input type="range">`. Dragging only moves the
 * bar; the track seeks once, on release. Arrow keys step 5 s (15 s with Shift).
 */
export function useSeekBar() {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const seek = usePlayerStore((s) => s.seek);
  const [scrub, setScrub] = useState<number | null>(null);
  const dragging = useRef(false);
  const target = useRef<number | null>(null);
  const shown = scrub ?? currentTime;

  const release = () => {
    window.removeEventListener('pointerup', release);
    window.removeEventListener('pointercancel', release);
    dragging.current = false;
    if (target.current !== null) seek(target.current);
    target.current = null;
    setScrub(null);
  };

  return {
    shown,
    duration,
    scrubbing: scrub !== null,
    fraction: duration > 0 ? Math.min(1, shown / duration) : 0,
    inputProps: {
      type: 'range' as const,
      min: 0,
      max: duration || 100,
      step: 0.1,
      value: shown,
      'aria-label': 'Vị trí phát',
      onPointerDown: () => {
        dragging.current = true;
        // On window: the pointer may be released outside the bar.
        window.addEventListener('pointerup', release);
        window.addEventListener('pointercancel', release);
      },
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
        const value = Number(event.target.value);
        if (!dragging.current) { seek(value); return; }
        target.current = value;
        setScrub(value);
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        const step = event.shiftKey ? 15 : 5;
        let to: number | null = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowUp') to = currentTime + step;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') to = currentTime - step;
        if (to === null || event.ctrlKey || event.altKey || event.metaKey) return;
        event.preventDefault();
        seek(Math.max(0, to));
      },
    },
  };
}
