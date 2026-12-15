/**
 * True for a key chord that belongs to the browser or the system (Ctrl+V, Ctrl+1, Alt+Left…),
 * so the single-key shortcuts must leave it alone. Ctrl+Left/Right are ours: previous/next.
 */
export function isForeignChord(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'metaKey'>): boolean {
  if (event.altKey || event.metaKey) return true;
  return event.ctrlKey && event.code !== 'ArrowLeft' && event.code !== 'ArrowRight';
}
