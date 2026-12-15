// Detects a newer release on the VT app store (https://file.vppdangngoan.shop/ung-dung).
// The store's "version name" is compared with package.json's version; its numeric
// version code is an upload counter and says nothing about the app.
const STORE = 'https://file.vppdangngoan.shop';
// Identifier of the "VT Music Player Pro" store entry. It must match the store exactly.
const PACKAGE_NAME = 'VTMusicPlayerPro.Win';
const PAGE_URL = `${STORE}/ung-dung`;
const CHECK_URL = `${STORE}/api_app.php?action=check_updates&package_name=${PACKAGE_NAME}`;

export interface AppUpdate {
  version: string;
  pageUrl: string;
}

const parts = (version: string) => /^v?(\d+(?:\.\d+)*)$/i.exec(version.trim())?.[1].split('.').map(Number);

export function isNewerVersion(latest: string, current: string): boolean {
  const next = parts(latest);
  const now = parts(current);
  if (!next || !now) return false;
  for (let i = 0; i < Math.max(next.length, now.length); i++) {
    const difference = (next[i] ?? 0) - (now[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** Resolves to null when there is nothing newer or the store cannot be reached. */
export async function checkForUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AppUpdate | null> {
  try {
    const response = await fetchImpl(CHECK_URL, { signal: AbortSignal.timeout(10_000), credentials: 'omit' });
    if (!response.ok) return null;
    const body = await response.json();
    const entry = body?.all_checked?.[0];
    const version = String(entry?.latest_version_name ?? '').trim().replace(/^v/i, '');
    if (!isNewerVersion(version, currentVersion)) return null;
    const id = Number(entry.id);
    return { version, pageUrl: id > 0 ? `${PAGE_URL}?id=${id}` : PAGE_URL };
  } catch {
    return null;
  }
}
