// Parametric EQ bands as RBJ "Audio EQ Cookbook" biquads — the same filters Equalizer APO and
// AutoEQ use, so an imported ParametricEQ.txt sounds as it was designed.

export type PeqFilterType = 'peak' | 'lowshelf' | 'highshelf' | 'lowpass' | 'highpass' | 'bandpass' | 'notch';

export const PEQ_FILTER_TYPES: readonly PeqFilterType[] = [
  'peak', 'lowshelf', 'highshelf', 'lowpass', 'highpass', 'bandpass', 'notch',
];

/** Types whose gain field means something. */
export const hasGain = (type: PeqFilterType) => type === 'peak' || type === 'lowshelf' || type === 'highshelf';

export interface PeqBand {
  enabled: boolean;
  type: PeqFilterType;
  freq: number; // Hz
  gain: number; // dB (peak and shelves only)
  q: number;
}

export const PEQ_LIMITS = {
  maxBands: 32,
  freq: [10, 24000] as const,
  gain: [-30, 30] as const,
  q: [0.05, 30] as const,
  preamp: [-30, 12] as const,
};

const clamp = (value: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, value));

/** A band with every field inside the supported range (and finite). */
export function sanitizeBand(band: Partial<PeqBand>): PeqBand {
  const type = PEQ_FILTER_TYPES.includes(band.type as PeqFilterType) ? band.type as PeqFilterType : 'peak';
  const num = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return {
    enabled: band.enabled !== false,
    type,
    freq: clamp(num(band.freq, 1000), PEQ_LIMITS.freq),
    gain: hasGain(type) ? clamp(num(band.gain, 0), PEQ_LIMITS.gain) : 0,
    q: clamp(num(band.q, 0.707), PEQ_LIMITS.q),
  };
}

/** Normalised biquad: y = b0·x + b1·x₋₁ + b2·x₋₂ − a1·y₋₁ − a2·y₋₂. */
export interface Coefficients {
  b: [number, number, number];
  a: [number, number, number]; // a[0] is always 1
}

export function bandCoefficients(band: PeqBand, sampleRate: number): Coefficients {
  // Keep the centre below Nyquist so a 20 kHz band at 44.1 kHz stays stable.
  const f0 = Math.min(band.freq, sampleRate * 0.49);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * band.q);
  const A = 10 ** (band.gain / 40);
  const sqrtA2alpha = 2 * Math.sqrt(A) * alpha;
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  switch (band.type) {
    case 'lowshelf':
      b0 = A * ((A + 1) - (A - 1) * cos + sqrtA2alpha);
      b1 = 2 * A * ((A - 1) - (A + 1) * cos);
      b2 = A * ((A + 1) - (A - 1) * cos - sqrtA2alpha);
      a0 = (A + 1) + (A - 1) * cos + sqrtA2alpha;
      a1 = -2 * ((A - 1) + (A + 1) * cos);
      a2 = (A + 1) + (A - 1) * cos - sqrtA2alpha;
      break;
    case 'highshelf':
      b0 = A * ((A + 1) + (A - 1) * cos + sqrtA2alpha);
      b1 = -2 * A * ((A - 1) + (A + 1) * cos);
      b2 = A * ((A + 1) + (A - 1) * cos - sqrtA2alpha);
      a0 = (A + 1) - (A - 1) * cos + sqrtA2alpha;
      a1 = 2 * ((A - 1) - (A + 1) * cos);
      a2 = (A + 1) - (A - 1) * cos - sqrtA2alpha;
      break;
    case 'lowpass':
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'highpass':
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'bandpass':
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'notch':
      b0 = 1; b1 = -2 * cos; b2 = 1;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'peak':
    default:
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
  }
  return { b: [b0 / a0, b1 / a0, b2 / a0], a: [1, a1 / a0, a2 / a0] };
}

/** |H(f)| in dB of one biquad. */
export function magnitudeDb(c: Coefficients, freq: number, sampleRate: number): number {
  const w = (2 * Math.PI * freq) / sampleRate;
  const cos1 = Math.cos(w), sin1 = Math.sin(w), cos2 = Math.cos(2 * w), sin2 = Math.sin(2 * w);
  const nr = c.b[0] + c.b[1] * cos1 + c.b[2] * cos2;
  const ni = -(c.b[1] * sin1 + c.b[2] * sin2);
  const dr = c.a[0] + c.a[1] * cos1 + c.a[2] * cos2;
  const di = -(c.a[1] * sin1 + c.a[2] * sin2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
}

/** Response of the whole EQ (preamp + enabled bands) at each frequency, in dB. */
export function eqResponseDb(bands: readonly PeqBand[], preampDb: number, freqs: readonly number[], sampleRate = 48000): number[] {
  const coefficients = bands.filter((band) => band.enabled).map((band) => bandCoefficients(band, sampleRate));
  return freqs.map((freq) => coefficients.reduce((sum, c) => sum + magnitudeDb(c, freq, sampleRate), preampDb));
}

/** The highest point of the response: how far the EQ can push a full-scale signal past 0 dBFS. */
export function peakGainDb(bands: readonly PeqBand[], preampDb: number, sampleRate = 48000): number {
  const freqs = logFrequencies(20, 20000, 400);
  return Math.max(...eqResponseDb(bands, preampDb, freqs, sampleRate));
}

export function logFrequencies(from: number, to: number, points: number): number[] {
  const ratio = Math.log(to / from);
  return Array.from({ length: points }, (_, i) => from * Math.exp((ratio * i) / (points - 1)));
}
