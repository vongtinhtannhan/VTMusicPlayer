import { get, set } from 'idb-keyval';
import type { ScrobbleConfig, Track } from '../types';

const STORAGE_KEY_SCROBBLE = 'vt_music_scrobble_config';
const STORAGE_KEY_SCROBBLE_LOGS = 'vt_music_scrobble_logs';

export interface ScrobbleLog {
  id: string;
  trackTitle: string;
  artist: string;
  album: string;
  timestamp: number;
  service: 'Last.fm' | 'ListenBrainz' | 'Local';
  status: 'success' | 'pending' | 'failed';
  message?: string;
}

export class ScrobbleService {
  private static config: ScrobbleConfig = {
    lastFmEnabled: false,
    lastFmUsername: '',
    lastFmApiKey: '',
    listenBrainzEnabled: false,
    listenBrainzToken: '',
    scrobbleThresholdPercent: 50,
  };

  private static currentScrobbledTrackId: string | null = null;

  public static async init(): Promise<ScrobbleConfig> {
    try {
      const saved = await get<ScrobbleConfig>(STORAGE_KEY_SCROBBLE);
      const credentials = await window.electronAPI?.readProtectedCredentials?.();
      let lastFmApiKey = credentials?.lastfm || saved?.lastFmApiKey || '';
      let listenBrainzToken = credentials?.listenbrainz || saved?.listenBrainzToken || '';

      if (!credentials?.lastfm && saved?.lastFmApiKey && window.electronAPI?.storeProtectedCredential) {
        if (await window.electronAPI.storeProtectedCredential('lastfm', saved.lastFmApiKey)) {
          lastFmApiKey = saved.lastFmApiKey;
        }
      }
      if (!credentials?.listenbrainz && saved?.listenBrainzToken && window.electronAPI?.storeProtectedCredential) {
        if (await window.electronAPI.storeProtectedCredential('listenbrainz', saved.listenBrainzToken)) {
          listenBrainzToken = saved.listenBrainzToken;
        }
      }

      this.config = { ...this.config, ...saved, lastFmApiKey, listenBrainzToken };
      await set(STORAGE_KEY_SCROBBLE, {
        ...this.config,
        lastFmApiKey: '',
        listenBrainzToken: '',
      });
    } catch (e) {
      console.warn('Failed to load scrobble config:', e);
    }
    return this.config;
  }

  public static getConfig(): ScrobbleConfig {
    return this.config;
  }

  public static async saveConfig(cfg: Partial<ScrobbleConfig>): Promise<void> {
    const updated = { ...this.config, ...cfg };
    if (window.electronAPI?.storeProtectedCredential) {
      const savedLastFm = await window.electronAPI.storeProtectedCredential('lastfm', updated.lastFmApiKey);
      const savedListenBrainz = await window.electronAPI.storeProtectedCredential('listenbrainz', updated.listenBrainzToken);
      if (!savedLastFm || !savedListenBrainz) {
        throw new Error('Không thể mã hóa thông tin xác thực trên thiết bị này.');
      }
    }
    this.config = updated;
    await set(STORAGE_KEY_SCROBBLE, {
      ...updated,
      lastFmApiKey: '',
      listenBrainzToken: '',
    });
  }

  public static checkAndScrobble(track: Track, listenedSeconds: number, duration: number): void {
    if (!track || duration <= 30 || track.isLiveStream) return;
    if (this.currentScrobbledTrackId === track.id) return; // Already scrobbled this play

    const thresholdSeconds = Math.min(
      duration * (this.config.scrobbleThresholdPercent / 100),
      240
    );
    if (listenedSeconds >= thresholdSeconds) {
      this.currentScrobbledTrackId = track.id;
      this.performScrobble(track);
    }
  }

  public static resetTrack(): void {
    this.currentScrobbledTrackId = null;
  }

  private static async performScrobble(track: Track): Promise<void> {
    const service = this.config.listenBrainzEnabled && this.config.listenBrainzToken
      ? 'ListenBrainz'
      : this.config.lastFmEnabled
        ? 'Last.fm'
        : 'Local';
    const log: ScrobbleLog = {
      id: `scrobble_${Date.now()}`,
      trackTitle: track.title,
      artist: track.artist,
      album: track.album,
      timestamp: Date.now(),
      service,
      status: 'pending',
      message: service === 'Local'
        ? 'Đã lưu trong lịch sử cục bộ; chưa gửi dịch vụ nào.'
        : service === 'Last.fm'
          ? 'Chưa kết nối phiên Last.fm'
          : undefined,
    };

    try {
      if (service === 'ListenBrainz') {
        const response = await fetch('https://api.listenbrainz.org/1/submit-listens', {
          method: 'POST',
          headers: {
            Authorization: `Token ${this.config.listenBrainzToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            listen_type: 'single',
            payload: [{
              listened_at: Math.floor(log.timestamp / 1000),
              track_metadata: {
                artist_name: track.artist,
                track_name: track.title,
                release_name: track.album,
              },
            }],
          }),
          signal: AbortSignal.timeout(10_000),
        });
        const result = await response.json();
        if (!response.ok || result?.status !== 'ok') {
          throw new Error(result?.error || `ListenBrainz HTTP ${response.status}`);
        }
        log.status = 'success';
      }
    } catch (err) {
      log.status = 'failed';
      log.message = err instanceof Error ? err.message : 'Không thể đồng bộ scrobble.';
      console.warn('Scrobble submission failed:', err);
    }

    try {
      const existing = (await get<ScrobbleLog[]>(STORAGE_KEY_SCROBBLE_LOGS)) || [];
      const updated = [log, ...existing.filter((saved) => saved.id !== log.id)].slice(0, 100);
      await set(STORAGE_KEY_SCROBBLE_LOGS, updated);
    } catch (err) {
      console.warn('Scrobble log error:', err);
    }
  }

  public static async getLogs(): Promise<ScrobbleLog[]> {
    try {
      return (await get<ScrobbleLog[]>(STORAGE_KEY_SCROBBLE_LOGS)) || [];
    } catch {
      return [];
    }
  }
}
