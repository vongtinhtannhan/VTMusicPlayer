// Accent colour helpers. Pure module (no imports) so it can be tested on its own.

export type Rgb = [number, number, number];

const FALLBACK: Rgb = [244, 63, 94];

/** `rgb(r, g, b)`, `rgba(...)` or `#rgb` / `#rrggbb`; anything else gives null. */
export function parseColor(value: string | null | undefined): Rgb | null {
  if (!value) return null;
  const v = value.trim();
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(v);
  if (rgb) return [Math.min(255, +rgb[1]), Math.min(255, +rgb[2]), Math.min(255, +rgb[3])];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (!hex) return null;
  const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** h in degrees [0, 360), s and l in [0, 1]. */
export function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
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

export function hslToRgb(h: number, s: number, l: number): Rgb {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

const css = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface AccentPalette {
  /** The main accent: vivid enough for a button or a glow, never muddy or too dark. */
  base: string;
  /** Lighter tint of the same hue (highlights, wave start). */
  light: string;
  /** A neighbouring hue (about +38°) so gradients have depth without leaving the cover's family. */
  shift: string;
  /** Deep shade for shadows. */
  deep: string;
}

/** Turn any cover colour into a usable, consistent accent set. Greys stay grey. */
export function accentPalette(color: string | null | undefined): AccentPalette {
  const [h, s0, l0] = rgbToHsl(parseColor(color) ?? FALLBACK);
  const grey = s0 < 0.1;
  const s = grey ? s0 : clamp(s0, 0.5, 0.9);
  const l = clamp(l0, 0.5, 0.62);
  return {
    base: css(hslToRgb(h, s, l)),
    light: css(hslToRgb(h, s, Math.min(0.8, l + 0.16))),
    shift: css(hslToRgb(grey ? h : h + 38, s, clamp(l - 0.04, 0.4, 0.6))),
    deep: css(hslToRgb(h, s, 0.22)),
  };
}

/** Same colour with alpha, e.g. for box-shadow. */
export function accentAlpha(color: string | null | undefined, alpha: number): string {
  const [r, g, b] = parseColor(color) ?? FALLBACK;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
