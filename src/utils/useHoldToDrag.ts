import { useEffect, useRef, useState } from 'react';
import type React from 'react';

interface HoldToDragOptions {
  disabled?: boolean;
  /** How long the pointer must stay pressed before dragging starts. */
  holdMs?: number;
  onDragStart?: () => void;
  /** Offset from the press point, in screen pixels. */
  onDragMove: (dx: number, dy: number) => void;
  onDragEnd?: () => void;
}

export type HoldDragState = 'idle' | 'holding' | 'dragging';

/** Movement (px) that turns a press into a drag; smaller jitter still counts as a click. */
const DRAG_THRESHOLD = 3;

/**
 * Press and drag to move an element. Dragging starts as soon as the pressed
 * pointer moves a few pixels, or after holding still for `holdMs` (the element
 * then shows it is picked up). Screen coordinates are used so the offsets stay
 * correct even when the dragged thing is the window itself.
 */
export function useHoldToDrag({ disabled, holdMs = 250, onDragStart, onDragMove, onDragEnd }: HoldToDragOptions) {
  const [state, setState] = useState<HoldDragState>('idle');
  const callbacks = useRef({ onDragStart, onDragMove, onDragEnd });
  callbacks.current = { onDragStart, onDragMove, onDragEnd };
  const session = useRef({ timer: 0, pointerId: -1, startX: 0, startY: 0, active: false, el: null as HTMLElement | null });

  const reset = () => {
    const s = session.current;
    window.clearTimeout(s.timer);
    s.timer = 0;
    if (s.el && s.pointerId >= 0) {
      try {
        s.el.releasePointerCapture(s.pointerId);
      } catch {
        // already released
      }
    }
    const wasActive = s.active;
    s.active = false;
    s.pointerId = -1;
    s.el = null;
    setState('idle');
    if (wasActive) callbacks.current.onDragEnd?.();
  };

  useEffect(() => () => window.clearTimeout(session.current.timer), []);
  useEffect(() => {
    if (disabled && session.current.pointerId >= 0) reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (disabled || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, select, a, [data-no-drag]')) return;
    const s = session.current;
    s.pointerId = e.pointerId;
    s.startX = e.screenX;
    s.startY = e.screenY;
    s.el = e.currentTarget;
    e.currentTarget.setPointerCapture(e.pointerId);
    setState('holding');
    s.timer = window.setTimeout(() => {
      s.timer = 0;
      s.active = true;
      setState('dragging');
      callbacks.current.onDragStart?.();
    }, holdMs);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const s = session.current;
    if (e.pointerId !== s.pointerId) return;
    const dx = e.screenX - s.startX;
    const dy = e.screenY - s.startY;
    if (!s.active) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      // Pressed and moving: pick the bar up straight away instead of waiting for the hold.
      window.clearTimeout(s.timer);
      s.timer = 0;
      s.active = true;
      setState('dragging');
      callbacks.current.onDragStart?.();
    }
    callbacks.current.onDragMove(dx, dy);
  };

  const onPointerEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerId === session.current.pointerId) reset();
  };

  return {
    state,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
  };
}
