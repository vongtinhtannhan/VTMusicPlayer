import type { LyricLine } from '../types';

interface TranslationResult { translatedLines: LyricLine[]; detectedLang: string; targetLang: string }
interface CachedTranslation { translations: Array<string | undefined>; detectedLang: string; targetLang: string }
interface PendingTranslation {
  controller: AbortController;
  promise: Promise<CachedTranslation>;
  consumers: number;
  settled: boolean;
}

function applyTranslation(lines: LyricLine[], cached: CachedTranslation): TranslationResult {
  return { translatedLines: lines.map((line, index) => ({ ...line, translation: cached.translations[index] })),
    detectedLang: cached.detectedLang, targetLang: cached.targetLang };
}

async function translate(texts: string[], forceTargetLang: 'en' | 'vi' | undefined, signal: AbortSignal): Promise<CachedTranslation> {
  const get = async (target: string) => {
    signal.throwIfAborted();
    const params = new URLSearchParams({ client: 'gtx', sl: 'auto', tl: target, dt: 't', q: texts.join('\n') });
    const response = await fetch(`https://translate.googleapis.com/translate_a/single?${params}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
    if (!response.ok) throw new Error('Translation request failed');
    const data = await response.json();
    signal.throwIfAborted();
    return data;
  };
  const probe = await get('en');
  const detectedLang = String(probe?.[2] || 'en');
  const targetLang = forceTargetLang || (detectedLang === 'en' ? 'vi' : 'en');
  const data = targetLang === 'en' ? probe : await get(targetLang);
  const chunks = data?.[0] as Array<[string, string]> | undefined;
  const raw = chunks?.map((chunk) => chunk[0]).join('') || '';
  if (!raw.trim()) throw new Error('Translation returned no text');
  const translated = raw.split('\n');
  return { translations: texts.map((_text, i) => {
    const text = translated[i]?.trim();
    return text && text !== '♪' ? text : undefined;
  }), detectedLang, targetLang };
}

export class TranslationService {
  private static cache = new Map<string, { value: CachedTranslation; bytes: number }>();
  private static cacheBytes = 0;
  private static pending = new Map<string, PendingTranslation>();

  public static async translateLyrics(lines: LyricLine[], forceTargetLang?: 'en' | 'vi', signal?: AbortSignal): Promise<TranslationResult> {
    signal?.throwIfAborted();
    const texts = lines.map((line) => line.text === '♪' ? '' : line.text);
    if (!texts.some(Boolean)) return { translatedLines: lines, detectedLang: 'unknown', targetLang: forceTargetLang || 'vi' };
    // Include line boundaries; only words are shared, never line/word timing.
    const key = JSON.stringify([texts, forceTargetLang || 'auto']);
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return applyTranslation(lines, cached.value);
    }
    let entry = this.pending.get(key);
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, consumers: 0, settled: false, promise: undefined! };
      const job = entry;
      entry.promise = translate(texts, forceTargetLang, controller.signal).then((value) => {
        controller.signal.throwIfAborted();
        const bytes = 2 * (key.length + value.translations.reduce((sum, text) => sum + (text?.length || 0), 0));
        if (bytes <= 2 * 1024 * 1024) {
          this.cache.set(key, { value, bytes });
          this.cacheBytes += bytes;
          while (this.cache.size > 200 || this.cacheBytes > 2 * 1024 * 1024) {
            const oldest = this.cache.keys().next().value!;
            this.cacheBytes -= this.cache.get(oldest)!.bytes;
            this.cache.delete(oldest);
          }
        }
        return value;
      }).finally(() => {
        job.settled = true;
        if (this.pending.get(key) === job) this.pending.delete(key);
      });
      this.pending.set(key, entry);
    }
    const job = entry;
    job.consumers++;
    try {
      const result = await new Promise<CachedTranslation>((resolve, reject) => {
        let finished = false;
        const release = () => {
          if (finished) return;
          finished = true;
          signal?.removeEventListener('abort', abort);
          if (--job.consumers === 0 && !job.settled) {
            if (this.pending.get(key) === job) this.pending.delete(key);
            job.controller.abort();
          }
        };
        const abort = () => { release(); reject(signal?.reason); };
        signal?.addEventListener('abort', abort, { once: true });
        job.promise.then((value) => { if (!finished) { release(); resolve(value); } },
          (error) => { if (!finished) { release(); reject(error); } });
        if (signal?.aborted) abort();
      });
      return applyTranslation(lines, result);
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      console.warn('Lyric translation failed:', error);
      return { translatedLines: lines, detectedLang: 'unknown', targetLang: forceTargetLang || 'vi' };
    }
  }
}
