// Kept apart so the meter client can be tested without a bundler (import.meta is module-only).
export function createMeterWorker(): Worker {
  return new Worker(new URL('../../workers/loudnessMeter.worker.ts', import.meta.url), { type: 'module' });
}
