/**
 * Scroll `element` into view inside its nearest scrollable ancestor only.
 *
 * `Element.scrollIntoView` also scrolls every ancestor that can scroll, including
 * `overflow: hidden` ones and fixed full-screen overlays. In Now Playing that nudges the
 * whole overlay up (header cut off, empty band at the bottom) — this helper avoids that.
 */
export function scrollIntoContainer(
  element: HTMLElement | null,
  { block = 'center', behavior = 'auto' }: { block?: 'start' | 'center'; behavior?: ScrollBehavior } = {},
): void {
  if (!element) return;
  const scroller = findScroller(element);
  if (!scroller) return;
  const box = scroller.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  const offset = rect.top - box.top + scroller.scrollTop;
  const top = block === 'center' ? offset - (scroller.clientHeight - rect.height) / 2 : offset;
  scroller.scrollTo({ top: Math.max(0, top), behavior });
}

function findScroller(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}
