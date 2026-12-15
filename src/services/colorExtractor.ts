import { accentPalette, rgbToHsl, type Rgb } from '../utils/accent';

const FALLBACK = 'rgb(244, 63, 94)';
const SIZE = 32;
const BINS = 24;

export class ColorExtractor {
  private static cache = new Map<string, string>();

  /**
   * `cacheKey` should be stable for the image (e.g. a cover id). Object URLs
   * change on every load and data URLs are huge, so neither makes a good key.
   */
  public static async extractDominantColor(imageUrl: string, cacheKey = imageUrl): Promise<string> {
    if (!imageUrl) return 'rgb(244, 63, 94)'; // default rose-500
    if (cacheKey.length > 2048) cacheKey = `${cacheKey.length}:${cacheKey.slice(-512)}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
    }

    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';

      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = SIZE;
          canvas.height = SIZE;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve('rgb(244, 63, 94)');
            return;
          }

          ctx.drawImage(img, 0, 0, SIZE, SIZE);
          const data = ctx.getImageData(0, 0, SIZE, SIZE).data;

          // Averaging every pixel turns a colourful cover into mud. Instead, vote by hue, weighted
          // by saturation, and take the strongest hue's colour; a grey cover falls back to its average.
          const bins = Array.from({ length: BINS }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
          let avgR = 0, avgG = 0, avgB = 0, count = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] < 128) continue;
            const rgb: Rgb = [data[i], data[i + 1], data[i + 2]];
            const [h, sat, l] = rgbToHsl(rgb);
            if (l < 0.08 || l > 0.94) continue;
            avgR += rgb[0]; avgG += rgb[1]; avgB += rgb[2]; count++;
            const weight = sat * sat * (1 - Math.abs(2 * l - 1) * 0.6);
            const bin = bins[Math.floor(h / (360 / BINS)) % BINS];
            bin.w += weight; bin.r += rgb[0] * weight; bin.g += rgb[1] * weight; bin.b += rgb[2] * weight;
          }
          if (count === 0) {
            resolve(FALLBACK);
            return;
          }
          const best = bins.reduce((a, c) => (c.w > a.w ? c : a));
          const source = best.w > count * 0.012
            ? `rgb(${Math.round(best.r / best.w)}, ${Math.round(best.g / best.w)}, ${Math.round(best.b / best.w)})`
            : `rgb(${Math.round(avgR / count)}, ${Math.round(avgG / count)}, ${Math.round(avgB / count)})`;
          const accent = accentPalette(source).base;
          this.cache.set(cacheKey, accent);
          resolve(accent);
        } catch {
          resolve('rgb(244, 63, 94)');
        }
      };

      img.onerror = () => {
        resolve('rgb(244, 63, 94)');
      };

      img.src = imageUrl;
    });
  }
}
