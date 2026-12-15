// Lõi dùng chung cho các hiệu ứng của VT Ambient Visualizer:
// phân tích phổ (băng tần log, làm mượt, nhịp trống) và bảng màu lấy từ ảnh bìa.

export const TAU = Math.PI * 2;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const rand = (a: number, b: number) => a + Math.random() * (b - a);

export const BAND_COUNT = 64;

export interface Palette {
  h: number;
  s: number;
  /** Màu cố định theo chỉ số 0..3 (chủ đạo, lân cận, bổ sung, lân cận ngược). */
  c: (i: number, a?: number, l?: number) => string;
  /** Lệch sắc độ liên tục: k = -1..1 quanh màu chủ đạo. */
  mix: (k: number, a?: number, l?: number) => string;
  /** Màu HSL tuyệt đối. */
  hsl: (hue: number, a?: number, l?: number, s?: number) => string;
}

function parseColor(input: string): [number, number, number] {
  const text = (input || '').trim();
  const rgb = text.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const v = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
  }
  return [244, 63, 94];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

const OFFSETS = [0, 40, 160, -45];

export function makePalette(color: string): Palette {
  const [r, g, b] = parseColor(color);
  const [h0, s0] = rgbToHsl(r, g, b);
  // Ảnh bìa xám/nhạt vẫn cần màu rực để hiệu ứng nổi bật.
  const s = Math.round(clamp(s0, 0.6, 0.95) * 100);
  const hsl = (hue: number, a = 1, l = 58, sat = s) =>
    `hsla(${Math.round(((hue % 360) + 360) % 360)}, ${sat}%, ${Math.round(clamp(l, 4, 96))}%, ${a.toFixed(3)})`;
  return {
    h: h0,
    s,
    hsl,
    c: (i, a = 1, l = 0) => hsl(h0 + OFFSETS[((i % 4) + 4) % 4], a, 58 + l),
    mix: (k, a = 1, l = 0) => hsl(h0 + k * 70, a, 58 + l),
  };
}

/** Phân tích phổ: băng tần theo thang log, làm mượt lên nhanh – xuống chậm, và phát hiện nhịp. */
export class Analyzer {
  readonly bands = new Float32Array(BAND_COUNT);
  private readonly targets = new Float32Array(BAND_COUNT);
  bass = 0;
  mid = 0;
  treble = 0;
  level = 0;
  /** Xung nhịp: nhảy lên 1 khi có beat rồi tắt dần. */
  kick = 0;
  /** true đúng một khung hình khi phát hiện beat. */
  beat = false;
  private bassAvg = 0;
  private lastBeat = 0;

  update(spectrum: Uint8Array, dt: number, now: number, sampleRate = 48000): void {
    const bins = spectrum.length;
    const binHz = sampleRate / 2 / Math.max(1, bins);
    const fMin = 40;
    const fMax = Math.min(16000, sampleRate / 2 - 200);
    const ratio = fMax / fMin;
    for (let i = 0; i < BAND_COUNT; i++) {
      const b0 = (fMin * Math.pow(ratio, i / BAND_COUNT)) / binHz;
      const b1 = (fMin * Math.pow(ratio, (i + 1) / BAND_COUNT)) / binHz;
      let sum = 0;
      if (b1 - b0 < 1) {
        const p = clamp((b0 + b1) / 2, 0, bins - 1);
        const lo = Math.floor(p);
        const f = p - lo;
        sum = (spectrum[lo] || 0) * (1 - f) + (spectrum[Math.min(bins - 1, lo + 1)] || 0) * f;
      } else {
        const lo = Math.floor(b0);
        const hi = Math.min(bins - 1, Math.ceil(b1));
        let n = 0;
        for (let k = lo; k <= hi; k++) {
          sum += spectrum[k] || 0;
          n++;
        }
        sum /= Math.max(1, n);
      }
      // Cắt nền ồn, nén nhẹ và bù phần treble vốn yếu hơn.
      let v = clamp((sum / 255 - 0.3) / 0.7, 0, 1);
      v = Math.pow(v, 1.15) * (1 + (i / BAND_COUNT) * 0.45);
      this.targets[i] = clamp(v, 0, 1);
    }

    const attack = 1 - Math.exp(-dt * 30);
    const release = 1 - Math.exp(-dt * 7.5);
    let bass = 0;
    let mid = 0;
    let treble = 0;
    let rawBass = 0;
    for (let i = 0; i < BAND_COUNT; i++) {
      const cur = this.bands[i];
      const tgt = this.targets[i];
      const next = cur + (tgt - cur) * (tgt > cur ? attack : release);
      this.bands[i] = next;
      if (i < 10) { bass += next; rawBass += tgt; }
      else if (i < 36) mid += next;
      else treble += next;
    }
    this.bass = bass / 10;
    this.mid = mid / 26;
    this.treble = treble / 28;
    this.level = this.bass * 0.4 + this.mid * 0.4 + this.treble * 0.2;
    rawBass /= 10;

    this.bassAvg += (rawBass - this.bassAvg) * (1 - Math.exp(-dt * 1.6));
    this.beat = false;
    if (rawBass > 0.3 && rawBass > this.bassAvg * 1.16 + 0.05 && now - this.lastBeat > 170) {
      this.lastBeat = now;
      this.beat = true;
      this.kick = clamp(0.55 + (rawBass - this.bassAvg) * 2.5, 0.55, 1);
    } else {
      this.kick *= Math.exp(-dt * 6);
    }
  }

  /** Giá trị băng tần nội suy, u = 0 (trầm) … 1 (treble). */
  at(u: number): number {
    const p = clamp(u, 0, 1) * (BAND_COUNT - 1);
    const i = Math.floor(p);
    const f = p - i;
    return this.bands[i] * (1 - f) + this.bands[Math.min(BAND_COUNT - 1, i + 1)] * f;
  }

  /** Đối xứng qua tâm: trầm ở giữa, treble ở hai biên; u = 0..1 theo chiều ngang. */
  mirror(u: number): number {
    return this.at(Math.pow(Math.abs(u - 0.5) * 2, 0.85) * 0.94);
  }
}

export interface Anchor {
  x: number;
  y: number;
  r: number;
}

export interface Frame {
  w: number;
  h: number;
  dt: number;
  /** Thời gian chạy (giây). */
  t: number;
  a: Analyzer;
  pal: Palette;
  anchor: Anchor | null;
  playing: boolean;
}

export interface Effect {
  /** 0 = xóa sạch mỗi khung; >0 = độ mờ dần mỗi khung (vệt sáng). */
  trail: number;
  draw: (ctx: CanvasRenderingContext2D, f: Frame) => void;
}

export interface Pt {
  x: number;
  y: number;
}

/** Đường cong trơn đi qua các điểm (quadratic qua trung điểm). */
export function smoothCurve(ctx: CanvasRenderingContext2D, pts: Pt[], closed: boolean): void {
  const n = pts.length;
  if (n < 3) return;
  if (closed) {
    ctx.moveTo((pts[0].x + pts[n - 1].x) / 2, (pts[0].y + pts[n - 1].y) / 2);
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % n];
      ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
    }
    ctx.closePath();
  } else {
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < n - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
    }
    ctx.lineTo(pts[n - 1].x, pts[n - 1].y);
  }
}
