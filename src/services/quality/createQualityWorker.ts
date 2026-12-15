export function createQualityWorker(): Worker {
  return new Worker(new URL('../../workers/quality.worker.ts', import.meta.url), { type: 'module' });
}
