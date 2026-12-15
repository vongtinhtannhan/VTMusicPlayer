// EBU R128 / ITU-R BS.1770-4 integrated loudness and sample peak.
//
// K-weighting is the BS.1770 pre-filter (high shelf) followed by the RLB high-pass, with
// coefficients derived for the stream's own rate (the same analog prototypes libebur128 uses,
// which give the BS.1770 table values at 48 kHz). Blocks are 400 ms with a 100 ms hop, the
// absolute gate is −70 LUFS and the relative gate −10 LU below the absolute-gated mean. LFE is
// left out and surround channels weigh 1.41. Sample peak is the largest absolute sample, not
// true peak. The meter is streaming, so a long file can be measured in slices between yields.

export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** The two K-weighting sections (pre-filter shelf, RLB high-pass) for `rate` Hz. */
export function kWeighting(rate: number): [Biquad, Biquad] {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / rate);
  const Vh = 10 ** (G / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + K / Q + K * K;
  const highPass: Biquad = {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  return [shelf, highPass];
}

/** BS.1770 channel weights in Web Audio channel order. */
export function channelWeights(channels: number): number[] {
  switch (channels) {
    case 1: return [1];
    case 2: return [1, 1];
    case 4: return [1, 1, 1.41, 1.41]; // L R SL SR
    case 5: return [1, 1, 1, 1.41, 1.41]; // L R C SL SR
    case 6: return [1, 1, 1, 0, 1.41, 1.41]; // L R C LFE SL SR
    default: return new Array(Math.max(1, channels)).fill(1);
  }
}

const ABSOLUTE_GATE_LUFS = -70;
const RELATIVE_GATE_LU = -10;

export const energyToLufs = (energy: number) => -0.691 + 10 * Math.log10(energy);
export const lufsToEnergy = (lufs: number) => 10 ** ((lufs + 0.691) / 10);

export interface LoudnessResult {
  /** Integrated loudness, or null for silence / too short to hold one 400 ms block. */
  integratedLufs: number | null;
  /** Largest absolute sample (1.0 = full scale). */
  samplePeak: number;
  /** Blocks that passed both gates; weighs this track when combining an album. */
  gatedBlocks: number;
}

export class LoudnessMeter {
  private readonly weights: number[];
  private readonly sections: [Biquad, Biquad];
  // Per channel: z1/z2 of both sections (transposed direct form II).
  private readonly state: Float64Array;
  private readonly segmentFrames: number;
  private segmentSums: Float64Array;
  private framesInSegment = 0;
  private segments: number[] = [];
  private peak = 0;

  constructor(rate: number, channels: number) {
    this.weights = channelWeights(channels);
    this.sections = kWeighting(rate);
    this.state = new Float64Array(this.weights.length * 4);
    this.segmentFrames = Math.max(1, Math.round(rate * 0.1));
    this.segmentSums = new Float64Array(this.weights.length);
  }

  /** Feed frames [start, end) of each channel's samples. */
  process(channels: ArrayLike<number>[], start = 0, end = channels[0]?.length ?? 0): void {
    const count = Math.min(channels.length, this.weights.length);
    const [s, h] = this.sections;
    let frame = start;
    while (frame < end) {
      const stop = Math.min(end, frame + (this.segmentFrames - this.framesInSegment));
      for (let c = 0; c < count; c++) {
        if (this.weights[c] === 0) {
          // LFE: still counts towards the peak, not towards loudness.
          const data = channels[c];
          for (let i = frame; i < stop; i++) {
            const a = Math.abs(data[i]);
            if (a > this.peak) this.peak = a;
          }
          continue;
        }
        const data = channels[c];
        const o = c * 4;
        let z1 = this.state[o], z2 = this.state[o + 1], z3 = this.state[o + 2], z4 = this.state[o + 3];
        let sum = 0;
        let peak = this.peak;
        for (let i = frame; i < stop; i++) {
          const x = data[i];
          const a = x < 0 ? -x : x;
          if (a > peak) peak = a;
          const y1 = s.b0 * x + z1;
          z1 = s.b1 * x - s.a1 * y1 + z2;
          z2 = s.b2 * x - s.a2 * y1;
          const y2 = h.b0 * y1 + z3;
          z3 = h.b1 * y1 - h.a1 * y2 + z4;
          z4 = h.b2 * y1 - h.a2 * y2;
          sum += y2 * y2;
        }
        this.peak = peak;
        this.state[o] = z1; this.state[o + 1] = z2; this.state[o + 2] = z3; this.state[o + 3] = z4;
        this.segmentSums[c] += sum;
      }
      this.framesInSegment += stop - frame;
      frame = stop;
      if (this.framesInSegment === this.segmentFrames) {
        let energy = 0;
        for (let c = 0; c < count; c++) energy += this.weights[c] * (this.segmentSums[c] / this.segmentFrames);
        this.segments.push(energy);
        this.segmentSums.fill(0);
        this.framesInSegment = 0;
      }
    }
  }

  result(): LoudnessResult {
    const blocks: number[] = [];
    for (let k = 3; k < this.segments.length; k++) {
      blocks.push((this.segments[k - 3] + this.segments[k - 2] + this.segments[k - 1] + this.segments[k]) / 4);
    }
    const absolute = lufsToEnergy(ABSOLUTE_GATE_LUFS);
    const loud = blocks.filter((z) => z > absolute);
    if (loud.length === 0) return { integratedLufs: null, samplePeak: this.peak, gatedBlocks: 0 };
    const relative = lufsToEnergy(energyToLufs(loud.reduce((a, b) => a + b, 0) / loud.length) + RELATIVE_GATE_LU);
    const gated = loud.filter((z) => z > relative);
    if (gated.length === 0) return { integratedLufs: null, samplePeak: this.peak, gatedBlocks: 0 };
    return {
      integratedLufs: energyToLufs(gated.reduce((a, b) => a + b, 0) / gated.length),
      samplePeak: this.peak,
      gatedBlocks: gated.length,
    };
  }
}

/** Loudness of several tracks played as one (an album), weighting each by its gated blocks. */
export function combinedLoudness(parts: { lufs: number; blocks: number }[]): number | null {
  let energy = 0;
  let blocks = 0;
  for (const part of parts) {
    if (!Number.isFinite(part.lufs) || !(part.blocks > 0)) continue;
    energy += part.blocks * lufsToEnergy(part.lufs);
    blocks += part.blocks;
  }
  return blocks > 0 ? energyToLufs(energy / blocks) : null;
}

/** ReplayGain 2 tags are relative to −18 LUFS; R128 measurements are absolute. */
export const REPLAYGAIN_REFERENCE_LUFS = -18;
export const MAX_BOOST_DB = 12;
export const MAX_CUT_DB = -24;

/**
 * Gain (dB) that brings a track to `targetLufs`, from a measured loudness or a ReplayGain tag,
 * lowered when needed so the sample peak does not pass full scale (ReplayGain clip prevention).
 */
export function normalizationGainDb(input: {
  targetLufs: number;
  lufs?: number | null;
  tagGainDb?: number | null;
  peak?: number | null;
}): number | null {
  let gain: number;
  if (input.tagGainDb != null && Number.isFinite(input.tagGainDb)) {
    gain = input.tagGainDb + (input.targetLufs - REPLAYGAIN_REFERENCE_LUFS);
  } else if (input.lufs != null && Number.isFinite(input.lufs)) {
    gain = input.targetLufs - input.lufs;
  } else {
    return null;
  }
  if (input.peak != null && input.peak > 0) gain = Math.min(gain, -20 * Math.log10(input.peak));
  return Math.max(MAX_CUT_DB, Math.min(MAX_BOOST_DB, gain));
}
