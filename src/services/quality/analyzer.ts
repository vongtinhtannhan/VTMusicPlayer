// Spectral measurements for the lossless check.
//
// A lossy encoder (MP3, AAC, Vorbis…) low-passes the music at a fixed frequency, between
// about 16 and 20.5 kHz, drops whole high bands it cannot afford from frame to frame, and
// folds the treble of joint-stereo into the mid channel. Re-wrapping that as FLAC keeps the
// flat "lid", the holes and the collapsed stereo. A real recording reaches past 21.5 kHz, or
// fades out with a top edge that moves with the music.
//
// The track is cut into Hann-windowed frames (50 % overlap); band levels are kept in 100 Hz
// bands. Frames quieter than −60 dBFS are ignored for the top-edge statistics.

import { fft, splitTwoReal } from './fft';

export const BAND_HZ = 100;
/** The highest cutoff a common lossy encoder leaves (LAME 320 kbps, AAC 256 kbps). */
export const LOSSY_MAX_HZ = 20_500;
/** Content reaching this high is beyond every common lossy codec. */
export const GENUINE_REACH_HZ = 21_500;
/** A drop at least this steep across the cutoff is a wall (codec / resampler low-pass). */
export const WALL_DB = 25;
export const MIN_LOUD_FRAMES = 8;
const LOUD_FRAME_DBFS = -60;
const REFERENCE_FROM = 20; // 2 kHz
const REFERENCE_TO = 80; // 8 kHz
const HOLE_FROM = 120; // 12 kHz
const SPECTRUM_POINTS = 256;
const SPECTROGRAM_ROWS = 128;
const MAX_COLUMNS = 300;

const toDb = (power: number) => 10 * Math.log10(Math.max(power, 1e-30));

export function windowLength(rate: number): number {
  return rate <= 96_000 ? 8192 : 16384;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function interquartileRange(values: number[]): number | null {
  if (values.length < 4) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.round((sorted.length - 1) * q)];
  return at(0.75) - at(0.25);
}

const mean = (values: ArrayLike<number>, from: number, to: number) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i];
  return sum / Math.max(1, to - from);
};

/**
 * Level a band must pass to count as content: well under the 2–8 kHz reference, yet above the
 * spectrum's own noise floor when it has one (a full-band spectrum has no floor below the
 * reference, so the reference − 30 dB cap keeps all of it above the line).
 */
export function contentThreshold(levelsDb: ArrayLike<number>): number | null {
  if (levelsDb.length < REFERENCE_TO) return null;
  const reference = median(Array.from({ length: REFERENCE_TO - REFERENCE_FROM }, (_, i) => levelsDb[REFERENCE_FROM + i]))!;
  const span = 10;
  let floor = Infinity;
  for (let b = 10; b + span <= levelsDb.length; b++) floor = Math.min(floor, mean(levelsDb, b, b + span));
  if (!Number.isFinite(floor)) floor = reference;
  return Math.min(reference - 30, Math.max(reference - 75, floor + 10));
}

/**
 * Highest band with content: above the threshold both raw and on a 3-band average (the average
 * alone would let a wall spill one band up; the raw level alone would let one stray band count).
 */
export function cutoffBand(levelsDb: ArrayLike<number>, threshold = contentThreshold(levelsDb)): number | null {
  if (threshold === null) return null;
  for (let b = levelsDb.length - 1; b >= 0; b--) {
    if (levelsDb[b] <= threshold) continue;
    const smooth = mean(levelsDb, Math.max(0, b - 1), Math.min(levelsDb.length, b + 2));
    if (smooth > threshold) return b;
  }
  return null;
}

export const bandTopHz = (band: number) => (band + 1) * BAND_HZ;

/** Drop (dB) from just under the cutoff to just over it; null at the top of the range. */
export function slopeDb(levelsDb: ArrayLike<number>, cutoff: number): number | null {
  const aboveFrom = cutoff + 2;
  const aboveTo = Math.min(cutoff + 8, levelsDb.length);
  if (aboveTo <= aboveFrom) return null;
  const belowFrom = Math.max(0, cutoff - 6);
  const belowTo = Math.max(belowFrom + 1, cutoff - 1);
  return mean(levelsDb, belowFrom, belowTo) - mean(levelsDb, aboveFrom, aboveTo);
}

/** A ≥ 500 Hz run above 12 kHz that drops under the threshold while content continues above. */
export function hasHole(levelsDb: ArrayLike<number>, threshold: number, cutoff: number): boolean {
  if (cutoff <= HOLE_FROM + 5) return false;
  let run = 0;
  for (let b = HOLE_FROM; b < cutoff - 2; b++) {
    if (levelsDb[b] < threshold) {
      if (++run >= 5) return true;
    } else {
      run = 0;
    }
  }
  return false;
}

export interface SpectrumPoint { hz: number; db: number }

export interface Spectrogram {
  cols: number;
  rows: number;
  topHz: number;
  /** Row-major, row 0 = lowest frequency; 0..255 ↦ −120..0 dB below the loudest cell. */
  cells: Uint8Array;
}

export interface Measured {
  rate: number;
  channels: number;
  declaredBits: number | null;
  durationSecs: number;
  loudFrames: number;
  cutoffHz: number | null;
  slopeDb: number | null;
  stabilityIqrHz: number | null;
  holeFraction: number | null;
  stereoCollapseDb: number | null;
  channelDeltaHz: number | null;
  /** Bits the samples actually use; null when they are not whole integers of the declared depth. */
  realBits: number | null;
  quietLevelDbfs: number | null;
  ultrasonicDb: number | null;
  spectrum: SpectrumPoint[];
  cutoffTrack: number[];
  spectrogram: Spectrogram | null;
}

/**
 * Runs over a decoded track in time-boxed steps so it can share the UI thread:
 * `step(budgetMs)` returns the fraction done; `finish()` returns the measurements.
 */
export class QualityAnalyzer {
  private readonly n: number;
  private readonly hop: number;
  private readonly bandRanges: [number, number][];
  private readonly rowRanges: [number, number][];
  private readonly window: Float64Array;
  private readonly scale: number;
  private readonly frameCount: number;
  private readonly columns: number;
  private readonly left: Float32Array;
  private readonly right: Float32Array;
  private readonly stereo: boolean;

  private re: Float64Array;
  private im: Float64Array;
  private lRe: Float64Array; private lIm: Float64Array;
  private rRe: Float64Array; private rIm: Float64Array;
  private pL: Float64Array; private pR: Float64Array; private pM: Float64Array; private pS: Float64Array;
  private bandBuf: Float64Array;
  private bandDb: Float64Array;

  private sumMidBins: Float64Array;
  private sumL: Float64Array; private sumR: Float64Array; private sumM: Float64Array; private sumS: Float64Array;
  private grid: Float64Array;
  private gridCount: Uint32Array;
  private frame = 0;
  private loud = 0;
  private holes = 0;
  private frameCutoffs: { index: number; hz: number }[] = [];
  private frameRms: number[] = [];

  // Exact bit-depth check: every sample × 2^(bits−1) must be an integer; OR their bits.
  private bitScale: number;
  private bitOr = 0;
  private bitsExact = true;
  private bitsChecked = 0;

  constructor(
    channels: Float32Array[],
    private readonly rate: number,
    private readonly declaredBits: number | null,
    private readonly withSpectrogram = true,
  ) {
    this.left = channels[0];
    this.right = channels[1] ?? channels[0];
    this.stereo = channels.length > 1;
    this.n = windowLength(rate);
    this.hop = this.n / 2;
    const bins = this.n / 2 + 1;
    const binHz = rate / this.n;
    const nyquist = rate / 2;
    const ranges = (width: number, count: number) => Array.from({ length: count }, (_, b): [number, number] => {
      const lo = Math.min(bins, Math.ceil((b * width) / binHz));
      const hi = Math.min(bins, Math.max(lo + 1, Math.ceil(((b + 1) * width) / binHz)));
      return [lo, hi];
    });
    this.bandRanges = ranges(BAND_HZ, Math.floor(nyquist / BAND_HZ));
    this.rowRanges = ranges(nyquist / SPECTROGRAM_ROWS, SPECTROGRAM_ROWS);
    this.window = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.n);
    // Hann coherent gain 1/2: a full-scale sine peaks at N/4, read as 0 dB.
    this.scale = 1 / ((this.n / 4) ** 2);
    this.frameCount = this.left.length >= this.n ? Math.floor((this.left.length - this.n) / this.hop) + 1 : 0;
    this.columns = Math.max(1, Math.min(this.frameCount, MAX_COLUMNS));

    this.re = new Float64Array(this.n); this.im = new Float64Array(this.n);
    this.lRe = new Float64Array(bins); this.lIm = new Float64Array(bins);
    this.rRe = new Float64Array(bins); this.rIm = new Float64Array(bins);
    this.pL = new Float64Array(bins); this.pR = new Float64Array(bins);
    this.pM = new Float64Array(bins); this.pS = new Float64Array(bins);
    const bands = this.bandRanges.length;
    this.bandBuf = new Float64Array(bands);
    this.bandDb = new Float64Array(bands);
    this.sumMidBins = new Float64Array(bins);
    this.sumL = new Float64Array(bands); this.sumR = new Float64Array(bands);
    this.sumM = new Float64Array(bands); this.sumS = new Float64Array(bands);
    this.grid = new Float64Array(withSpectrogram ? SPECTROGRAM_ROWS * this.columns : 0);
    this.gridCount = new Uint32Array(this.columns);
    this.bitScale = declaredBits && declaredBits <= 24 ? 2 ** (declaredBits - 1) : 0;
  }

  get progress(): number {
    return this.frameCount === 0 ? 1 : this.frame / this.frameCount;
  }

  /** Analyse frames for about `budgetMs`; returns the fraction done. */
  step(budgetMs = 12): number {
    const until = performance.now() + budgetMs;
    while (this.frame < this.frameCount) {
      this.analyseFrame(this.frame++);
      if ((this.frame & 3) === 0 && performance.now() > until) break;
    }
    return this.progress;
  }

  private checkBits(from: number, to: number) {
    if (!this.bitScale || !this.bitsExact) return;
    const scale = this.bitScale;
    // Decoders differ on positive samples: Chromium maps 16-bit s ≥ 0 to s / 32767 and
    // s < 0 to s / 32768. Accept either mapping, within float32 rounding.
    const tolerance = 1e-3;
    for (const data of this.stereo ? [this.left, this.right] : [this.left]) {
      for (let i = from; i < to; i++) {
        const x = data[i];
        const v = x * scale;
        let s = Math.round(v);
        if (Math.abs(v - s) > tolerance) {
          const alt = x * (scale - 1);
          const altInt = Math.round(alt);
          if (x <= 0 || Math.abs(alt - altInt) > tolerance) { this.bitsExact = false; return; }
          s = altInt;
        }
        this.bitOr |= s;
      }
    }
    this.bitsChecked += to - from;
  }

  private bandPowers(power: Float64Array, ranges: [number, number][], out: Float64Array) {
    for (let b = 0; b < ranges.length; b++) {
      const [lo, hi] = ranges[b];
      let sum = 0;
      for (let k = lo; k < hi; k++) sum += power[k];
      out[b] = hi > lo ? sum / (hi - lo) : 0;
    }
  }

  private analyseFrame(index: number) {
    const start = index * this.hop;
    const { n, re, im, window } = this;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const l = this.left[start + i];
      const r = this.right[start + i];
      const m = 0.5 * (l + r);
      sumSq += m * m;
      re[i] = l * window[i];
      im[i] = r * window[i];
    }
    // Each sample is checked once: the first hop of every frame, plus the tail at the end.
    this.checkBits(start, start + this.hop);
    const rmsDbfs = toDb((sumSq / n) * 2);
    this.frameRms.push(rmsDbfs);

    fft(re, im);
    splitTwoReal(re, im, this.lRe, this.lIm, this.rRe, this.rIm);
    const bins = this.pL.length;
    for (let k = 0; k < bins; k++) {
      const a = this.lRe[k], b = this.lIm[k], c = this.rRe[k], d = this.rIm[k];
      this.pL[k] = (a * a + b * b) * this.scale;
      this.pR[k] = (c * c + d * d) * this.scale;
      const mr = (a + c) / 2, mi = (b + d) / 2, sr = (a - c) / 2, si = (b - d) / 2;
      this.pM[k] = (mr * mr + mi * mi) * this.scale;
      this.pS[k] = (sr * sr + si * si) * this.scale;
    }

    const column = Math.min(this.columns - 1, Math.floor((index * this.columns) / Math.max(1, this.frameCount)));
    if (this.withSpectrogram) {
      const rows = new Float64Array(SPECTROGRAM_ROWS);
      this.bandPowers(this.pM, this.rowRanges, rows);
      for (let r = 0; r < SPECTROGRAM_ROWS; r++) this.grid[r * this.columns + column] += rows[r];
      this.gridCount[column]++;
    }
    if (rmsDbfs < LOUD_FRAME_DBFS) return;
    this.loud++;
    for (let k = 0; k < bins; k++) this.sumMidBins[k] += this.pM[k];
    const accumulate = (power: Float64Array, sum: Float64Array) => {
      this.bandPowers(power, this.bandRanges, this.bandBuf);
      for (let b = 0; b < sum.length; b++) sum[b] += this.bandBuf[b];
    };
    accumulate(this.pL, this.sumL);
    accumulate(this.pR, this.sumR);
    accumulate(this.pS, this.sumS);
    accumulate(this.pM, this.sumM); // leaves this frame's mid bands in bandBuf

    for (let b = 0; b < this.bandBuf.length; b++) this.bandDb[b] = toDb(this.bandBuf[b]);
    const threshold = contentThreshold(this.bandDb);
    const cutoff = threshold === null ? null : cutoffBand(this.bandDb, threshold);
    if (threshold !== null && cutoff !== null) {
      const hz = bandTopHz(cutoff);
      this.frameCutoffs.push({ index, hz });
      // Holes are searched only where codecs cut: sparse treble or hi-res noise is not a hole.
      if (hz <= LOSSY_MAX_HZ && hasHole(this.bandDb, threshold, cutoff)) this.holes++;
    }
  }

  finish(): Measured {
    while (this.frame < this.frameCount) this.step(1000);
    this.checkBits(this.frameCount * this.hop, this.left.length);
    const loud = this.loud;
    const m: Measured = {
      rate: this.rate,
      channels: this.stereo ? 2 : 1,
      declaredBits: this.declaredBits,
      durationSecs: this.left.length / this.rate,
      loudFrames: loud,
      cutoffHz: null, slopeDb: null, stabilityIqrHz: null, holeFraction: null,
      stereoCollapseDb: null, channelDeltaHz: null, realBits: null, quietLevelDbfs: null, ultrasonicDb: null,
      spectrum: [], cutoffTrack: [], spectrogram: null,
    };
    if (this.bitScale && this.bitsExact && this.bitsChecked > 0) {
      // Trailing zero bits shared by every sample were padding.
      const or = this.bitOr >>> 0;
      m.realBits = or === 0 ? null : this.declaredBits! - Math.min(31, Math.clz32(or & -or) ^ 31);
    }
    const audible = this.frameRms.filter((level) => level > -150).sort((a, b) => a - b);
    if (audible.length > 0) m.quietLevelDbfs = audible[Math.floor(((audible.length - 1) * 5) / 100)];
    m.cutoffTrack = this.columnMedians();
    m.spectrogram = this.withSpectrogram ? this.buildSpectrogram() : null;
    if (loud === 0) return m;

    const average = (sum: Float64Array) => Array.from(sum, (s) => toDb(s / loud));
    const mid = average(this.sumM);
    const reference = median(mid.slice(REFERENCE_FROM, REFERENCE_TO));
    const cutoff = cutoffBand(mid);
    m.cutoffHz = cutoff === null ? null : bandTopHz(cutoff);
    m.slopeDb = cutoff === null ? null : slopeDb(mid, cutoff);
    if (loud >= MIN_LOUD_FRAMES) {
      m.stabilityIqrHz = interquartileRange(this.frameCutoffs.map((f) => f.hz));
      m.holeFraction = this.holes / loud;
    }
    if (this.stereo) {
      const l = cutoffBand(average(this.sumL));
      const r = cutoffBand(average(this.sumR));
      if (l !== null && r !== null) m.channelDeltaHz = Math.abs(bandTopHz(l) - bandTopHz(r));
      if (cutoff !== null) m.stereoCollapseDb = this.stereoCollapse(cutoff);
    }
    if (this.rate >= 88_200 && reference !== null) {
      const lo = 240; // 24 kHz
      const hi = Math.floor((0.9 * this.rate) / 2 / BAND_HZ);
      if (hi > lo && hi <= mid.length) m.ultrasonicDb = mean(mid, lo, hi) - reference;
    }
    m.spectrum = this.spectrumPoints();
    return m;
  }

  /** Side/mid ratio at 2–8 kHz minus the same from 14 kHz to under the cutoff (≤ 20 kHz). */
  private stereoCollapse(cutoff: number): number | null {
    const ratio = (from: number, to: number) => {
      let side = 0, mid = 0;
      for (let b = from; b < to; b++) { side += this.sumS[b]; mid += this.sumM[b]; }
      return toDb(side) - toDb(mid);
    };
    const low = ratio(REFERENCE_FROM, Math.min(REFERENCE_TO, this.sumM.length));
    if (low < -30) return null; // near-mono material
    const hiEnd = Math.min(cutoff - 3, 200);
    if (hiEnd < 150) return null;
    return low - ratio(140, hiEnd);
  }

  private columnMedians(): number[] {
    const buckets: number[][] = Array.from({ length: this.columns }, () => []);
    for (const { index, hz } of this.frameCutoffs) {
      buckets[Math.min(this.columns - 1, Math.floor((index * this.columns) / Math.max(1, this.frameCount)))].push(hz);
    }
    return buckets.map((bucket) => median(bucket) ?? 0);
  }

  private buildSpectrogram(): Spectrogram {
    const cols = this.columns;
    const db = new Float64Array(this.grid.length);
    let peak = -Infinity;
    for (let i = 0; i < db.length; i++) {
      db[i] = toDb(this.grid[i] / Math.max(1, this.gridCount[i % cols]));
      if (db[i] > peak) peak = db[i];
    }
    const cells = new Uint8Array(db.length);
    for (let i = 0; i < db.length; i++) {
      cells[i] = Math.round(Math.max(0, Math.min(1, (db[i] - peak + 120) / 120)) * 255);
    }
    return { cols, rows: SPECTROGRAM_ROWS, topHz: this.rate / 2, cells };
  }

  /** Average mid spectrum on a log axis from 20 Hz to Nyquist, relative to its loudest point. */
  private spectrumPoints(): SpectrumPoint[] {
    const binHz = this.rate / this.n;
    const top = this.rate / 2;
    const step = (top / 20) ** (1 / SPECTRUM_POINTS);
    const bins = this.sumMidBins.length;
    const points: SpectrumPoint[] = [];
    for (let i = 0; i < SPECTRUM_POINTS; i++) {
      const fLo = 20 * step ** i;
      const fHi = fLo * step;
      const a = Math.min(bins - 1, Math.floor(fLo / binHz));
      const b = Math.max(a + 1, Math.min(bins, Math.ceil(fHi / binHz)));
      points.push({ hz: Math.sqrt(fLo * fHi), db: toDb(mean(this.sumMidBins, a, b) / this.loud) });
    }
    const peak = Math.max(...points.map((p) => p.db));
    return points.map((p) => ({ hz: p.hz, db: Math.max(-160, p.db - peak) }));
  }
}
