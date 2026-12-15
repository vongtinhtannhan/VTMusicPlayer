// Iterative radix-2 complex FFT, with a helper that transforms two real channels at once
// (left as the real part, right as the imaginary part) and separates their spectra.

interface Tables {
  reverse: Uint32Array;
  cos: Float64Array;
  sin: Float64Array;
}

const tables = new Map<number, Tables>();

function tablesFor(n: number): Tables {
  let t = tables.get(n);
  if (t) return t;
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error(`FFT size must be a power of two, got ${n}`);
  const bits = Math.log2(n);
  const reverse = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    reverse[i] = r;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n);
    sin[k] = Math.sin((2 * Math.PI * k) / n);
  }
  t = { reverse, cos, sin };
  tables.set(n, t);
  return t;
}

/** Forward FFT (e^{-2πikn/N}) of re + i·im, in place. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  const { reverse, cos, sin } = tablesFor(n);
  for (let i = 0; i < n; i++) {
    const j = reverse[i];
    if (j > i) {
      let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
      tmp = im[i]; im[i] = im[j]; im[j] = tmp;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = n / size;
    for (let start = 0; start < n; start += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = start + j;
        const b = a + half;
        const c = cos[k];
        const s = sin[k];
        const tr = re[b] * c + im[b] * s;
        const ti = im[b] * c - re[b] * s;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

/**
 * Spectra of two real signals from one complex FFT of `left + i·right` (already windowed and
 * written into re/im). Writes bins 0..N/2 of each channel's complex spectrum.
 */
export function splitTwoReal(
  re: Float64Array,
  im: Float64Array,
  lRe: Float64Array, lIm: Float64Array,
  rRe: Float64Array, rIm: Float64Array,
): void {
  const n = re.length;
  for (let k = 0; k <= n / 2; k++) {
    const m = (n - k) % n;
    const a = re[k], b = im[k], c = re[m], d = im[m];
    lRe[k] = (a + c) / 2;
    lIm[k] = (b - d) / 2;
    rRe[k] = (b + d) / 2;
    rIm[k] = (c - a) / 2;
  }
}
