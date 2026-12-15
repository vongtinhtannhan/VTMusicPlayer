import { useEffect } from 'react';
import { create } from 'zustand';
import type { ExclusiveAudioOutput, WindowsAudioSnapshot } from '../types';

type OutputStatus =
  | { mode: 'shared' | 'opening' }
  | { mode: 'fallback'; reason: string }
  | { mode: 'exclusive'; details: ExclusiveAudioOutput };

function readOutputSetting(key: string): string {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}

function writeOutputSetting(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* Keep working with in-memory settings. */ }
}

export const useAudioOutputStore = create<{
  snapshot: WindowsAudioSnapshot | null;
  status: OutputStatus;
  exclusiveEnabled: boolean;
  endpointId: string;
  setExclusiveEnabled: (enabled: boolean) => void;
  setEndpointId: (id: string) => void;
}>((set) => ({
  snapshot: null,
  status: { mode: 'shared' },
  exclusiveEnabled: readOutputSetting('vt_wasapi_exclusive') === 'true',
  endpointId: readOutputSetting('vt_wasapi_endpoint'),
  setExclusiveEnabled: (enabled) => {
    writeOutputSetting('vt_wasapi_exclusive', String(enabled));
    set({ exclusiveEnabled: enabled });
  },
  setEndpointId: (id) => {
    writeOutputSetting('vt_wasapi_endpoint', id);
    set({ endpointId: id });
  },
}));

export function activeAudioOutput(
  status: OutputStatus,
  snapshot: WindowsAudioSnapshot | null,
) {
  if (status.mode === 'exclusive') {
    return {
      id: status.details.endpointId,
      name: status.details.endpointName || 'Thiết bị WASAPI',
    };
  }
  const active = snapshot?.endpoints.filter((device) => device.playing);
  if (active?.length !== 1) return null;
  return { id: active[0].id, name: active[0].name || 'Thiết bị âm thanh' };
}

// Live polling is only needed while something shows live route details (the
// output dialog / audio specs) or Exclusive mode is on. Otherwise the snapshot
// is refreshed on focus, device changes and when playback starts.
let liveViewers = 0;
let refreshNow: (() => void) | null = null;
let syncPolling: (() => void) | null = null;

/** Ask for a fresh snapshot (e.g. playback just started). */
export function refreshAudioOutputs(): void {
  refreshNow?.();
}

/** React hook: poll every few seconds while the calling component is mounted. */
export function useLiveAudioOutputs(): void {
  useEffect(() => {
    liveViewers++;
    syncPolling?.();
    refreshNow?.();
    return () => {
      liveViewers--;
      syncPolling?.();
    };
  }, []);
}

export const LIVE_POLL_MS = 3000;
export const BACKGROUND_POLL_MS = 30_000;

export function monitorAudioOutputs() {
  const read = window.electronAPI?.readWindowsAudioOutputs;
  if (!read) return;
  let stopped = false;
  let reading = false;
  let previous = '';
  let timer: number | undefined;
  let timerMs = 0;
  async function refresh() {
    if (stopped || reading) return;
    reading = true;
    try {
      const snapshot = await read!().catch(() => null);
      // A device owned by another client (including our own Exclusive session) cannot report
      // its Exclusive formats; keep the last known answer instead of dropping it.
      const before = useAudioOutputStore.getState().snapshot;
      if (snapshot && before) {
        for (const device of snapshot.endpoints) {
          if (!device.exclusive) device.exclusive = before.endpoints.find((old) => old.id === device.id)?.exclusive ?? null;
        }
      }
      const key = JSON.stringify(snapshot);
      if (!stopped && key !== previous) {
        previous = key;
        useAudioOutputStore.setState({ snapshot });
      }
    } finally { reading = false; }
  }
  // Windows pushes device and format changes (below), so polling is only a safety net: fast while
  // the output list is on screen, slow while Exclusive mode merely needs to stay current.
  const sync = () => {
    const visible = !stopped && document.visibilityState === 'visible';
    const wantedMs = !visible ? 0
      : liveViewers > 0 ? LIVE_POLL_MS
        : useAudioOutputStore.getState().exclusiveEnabled ? BACKGROUND_POLL_MS : 0;
    if (wantedMs === timerMs) return;
    if (timer !== undefined) clearInterval(timer);
    timer = wantedMs ? window.setInterval(refresh, wantedMs) : undefined;
    timerMs = wantedMs;
  };
  const onVisibility = () => {
    sync();
    if (document.visibilityState === 'visible') void refresh();
  };
  refreshNow = () => { void refresh(); };
  syncPolling = sync;
  const unsubscribe = useAudioOutputStore.subscribe((state, prev) => {
    if (state.exclusiveEnabled !== prev.exclusiveEnabled) sync();
  });
  void refresh();
  sync();
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', onVisibility);
  navigator.mediaDevices?.addEventListener('devicechange', refresh);
  // Windows pushes device/format changes; debounce bursts (a plug-in fires several events).
  let debounce: number | undefined;
  const unsubscribeChanges = window.electronAPI?.onWindowsAudioChanged?.(() => {
    clearTimeout(debounce);
    debounce = window.setTimeout(() => { void refresh(); }, 250);
  });
  return () => {
    stopped = true;
    clearTimeout(debounce);
    unsubscribeChanges?.();
    sync();
    unsubscribe();
    refreshNow = null;
    syncPolling = null;
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', onVisibility);
    navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  };
}
