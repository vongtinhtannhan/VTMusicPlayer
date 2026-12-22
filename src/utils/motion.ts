/** True when the user (or the system) asked for no decorative motion. */
export function motionOff(): boolean {
  return document.documentElement.dataset.fx === 'off' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A quick springy pop, e.g. on a heart or a star that was just switched on. */
export function pop(element: Element | null | undefined, delayMs = 0): void {
  if (!element || motionOff()) return;
  element.animate(
    [{ transform: 'scale(1)' }, { transform: 'scale(1.4)', offset: 0.4 }, { transform: 'scale(1)' }],
    { duration: 220, delay: delayMs, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
  );
}
