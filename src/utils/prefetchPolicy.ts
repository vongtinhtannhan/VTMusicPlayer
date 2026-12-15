export function canPrefetch(visible: boolean, connection?: { saveData?: boolean; effectiveType?: string }): boolean {
  return visible && !connection?.saveData && !['slow-2g', '2g', '3g'].includes(connection?.effectiveType || '');
}
