import type { Measured } from './analyzer';
import { createQualityWorker } from './createQualityWorker';

/** One disposable worker per job: termination cancels FFT and releases transferred PCM. */
export function analyzeQuality(
  channels: Float32Array[], sampleRate: number, declaredBits: number | null, spectrogram: boolean,
  onProgress?: (fraction: number) => void, signal?: AbortSignal,
): Promise<Measured> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    let worker: Worker;
    try { worker = createQualityWorker(); } catch {
      reject(new Error('Không thể mở worker kiểm tra chất lượng. Hãy thử lại.'));
      return;
    }
    let settled = false;
    const cleanup = () => {
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.terminate();
    };
    const fail = (error: unknown) => { cleanup(); reject(error); };
    const abort = () => fail(signal?.reason);
    const timer = setTimeout(() => fail(new Error('Kiểm tra chất lượng quá thời gian chờ.')), 300_000);
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = (event: MessageEvent<{ progress?: number; measured?: Measured; error?: string }>) => {
      if (settled) return;
      if (event.data.measured) { cleanup(); resolve(event.data.measured); }
      else if (event.data.error) fail(new Error(event.data.error));
      else if (event.data.progress !== undefined) {
        try { onProgress?.(event.data.progress); } catch (error) { fail(error); }
      }
    };
    worker.onerror = (event) => { event.preventDefault(); fail(new Error('Worker kiểm tra chất lượng đã dừng.')); };
    worker.onmessageerror = () => fail(new Error('Không đọc được kết quả kiểm tra chất lượng.'));
    try {
      worker.postMessage({ channels, sampleRate, declaredBits, spectrogram }, [...new Set(channels.map((item) => item.buffer))]);
    } catch (error) { fail(error); }
  });
}
