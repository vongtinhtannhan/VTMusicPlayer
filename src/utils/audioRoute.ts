/**
 * In shared mode Windows mixes everything at one fixed rate. When the track (or the Web Audio
 * graph) runs at a different rate, something resamples it, so the signal is not unchanged.
 * Returns a Vietnamese notice, or null when the rates match or either is unknown.
 */
export function resampleNotice(
  sourceRate: number | undefined | null,
  graphRate: number | undefined | null,
  mixRate: number | undefined | null,
): string | null {
  const khz = (hz: number) => `${Math.round(hz / 100) / 10} kHz`;
  if (!mixRate) return null;
  if (sourceRate && graphRate && sourceRate !== graphRate && graphRate === mixRate) {
    return `Tệp ${khz(sourceRate)} được trình duyệt đổi sang ${khz(graphRate)}. Hãy dùng WASAPI Exclusive để phát đúng tần số gốc.`;
  }
  if (sourceRate && sourceRate !== mixRate) {
    return `Windows sẽ đổi ${khz(sourceRate)} → ${khz(mixRate)} (bộ trộn dùng chung). Dùng WASAPI Exclusive hoặc đặt định dạng thiết bị trong Windows để tránh đổi tần số.`;
  }
  if (graphRate && graphRate !== mixRate) {
    return `Web Audio chạy ${khz(graphRate)} nhưng bộ trộn Windows là ${khz(mixRate)}, nên tín hiệu bị đổi tần số.`;
  }
  return null;
}

/** Containers the Exclusive (mpv) path accepts; keep in sync with electron/audio-path.cjs. */
export const EXCLUSIVE_FILE_PATTERN = /\.(flac|wav|aiff?|ape|m4a|alac)$/i;

const STANDARD_RATES = [44100, 48000, 88200, 96000, 176400, 192000, 352800, 384000];
const khzText = (hz: number) => `${Math.round(hz / 100) / 10} kHz`;

/** Whether a device's probed Exclusive formats can carry the track; null when nothing is wrong or unknown. */
export function exclusiveSupportNotice(
  sampleRate: number | undefined | null,
  bitsPerSample: number | undefined | null,
  caps: { rates: number[]; bits: number[] } | null | undefined,
): string | null {
  if (!caps || (!caps.rates.length && !caps.bits.length)) return null;
  if (sampleRate && STANDARD_RATES.includes(sampleRate) && !caps.rates.includes(sampleRate)) {
    return `Thiết bị không nhận ${khzText(sampleRate)} ở chế độ Exclusive (hỗ trợ: ${caps.rates.map(khzText).join(', ')}). Bài này sẽ phát ở chế độ chia sẻ.`;
  }
  if (bitsPerSample && caps.bits.length && bitsPerSample > Math.max(...caps.bits)) {
    return `Thiết bị chỉ nhận tối đa ${Math.max(...caps.bits)}-bit ở chế độ Exclusive, bài này là ${bitsPerSample}-bit.`;
  }
  return null;
}

/** What the Subsonic stream request asks the server for (mirrors useSubsonicStore.getStreamUrl). */
export function subsonicStreamNote(maxBitRate: number): { transcoded: boolean; text: string } {
  return maxBitRate > 0
    ? { transcoded: true, text: `Máy chủ chuyển mã sang MP3 ≤ ${maxBitRate} kbps theo cài đặt của bạn` }
    : { transcoded: false, text: 'Bản gốc, không yêu cầu chuyển mã' };
}

export interface RouteStage { id: string; label: string; value: string; tone: 'ok' | 'warn' | 'neutral' }

/** The signal path as a short chain of stages; `warn` marks a stage that changes the signal. */
export function buildRouteStages(input: {
  mode: 'shared' | 'opening' | 'exclusive' | 'fallback';
  sourceLabel: string | null;
  sourceSpec: string;
  transcoded: boolean;
  lossySource?: boolean;
  dsp: string[];
  graphRate?: number;
  mixRate?: number | null;
  resampled: boolean;
  exclusiveRate?: string;
  deviceName?: string | null;
}): RouteStage[] {
  const stages: RouteStage[] = [];
  if (input.sourceLabel) {
    stages.push({
      id: 'source', label: input.sourceLabel, value: input.sourceSpec || '—',
      tone: input.transcoded || input.lossySource ? 'warn' : 'ok',
    });
  }
  if (input.mode === 'exclusive') {
    stages.push({ id: 'process', label: 'Xử lý', value: 'Bỏ qua DSP của app', tone: 'ok' });
    stages.push({ id: 'output', label: 'Gửi WASAPI', value: input.exclusiveRate || '—', tone: 'ok' });
    stages.push({ id: 'mixer', label: 'Bộ trộn Windows', value: 'Bỏ qua', tone: 'ok' });
  } else {
    stages.push({
      id: 'process', label: 'Xử lý',
      value: input.dsp.length ? input.dsp.join(' · ') : 'Không có', tone: input.dsp.length ? 'warn' : 'ok',
    });
    stages.push({
      id: 'output', label: 'Web Audio',
      value: input.graphRate ? khzText(input.graphRate) : '—', tone: 'neutral',
    });
    stages.push({
      id: 'mixer', label: 'Bộ trộn Windows',
      value: input.mixRate ? khzText(input.mixRate) : '—', tone: input.resampled ? 'warn' : 'neutral',
    });
  }
  stages.push({ id: 'device', label: 'Thiết bị', value: input.deviceName || 'Chưa xác định', tone: 'neutral' });
  return stages;
}
