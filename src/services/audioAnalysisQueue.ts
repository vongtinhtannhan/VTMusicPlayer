// Shared by quality and loudness: a cancelled decode still owns the slot until
// decodeAudioData settles, since Web Audio cannot abort a decode in progress.
interface Job {
  run: () => Promise<void>;
  cancel: () => void;
  priority: boolean;
}
const queue: Job[] = [];
let active = false;

function pump(): void {
  if (active) return;
  const job = queue.shift();
  if (!job) return;
  active = true;
  void job.run().finally(() => { active = false; pump(); });
}

export function runAudioAnalysis<T>(task: () => Promise<T>, signal?: AbortSignal, priority = false): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const job: Job = {
      priority,
      cancel: () => {
        const index = queue.indexOf(job);
        if (index < 0) return;
        queue.splice(index, 1);
        signal?.removeEventListener('abort', job.cancel);
        reject(signal?.reason);
      },
      run: async () => {
        signal?.removeEventListener('abort', job.cancel);
        try { signal?.throwIfAborted(); resolve(await task()); } catch (error) { reject(error); }
      },
    };
    signal?.addEventListener('abort', job.cancel, { once: true });
    const firstBackground = priority ? queue.findIndex((item) => !item.priority) : -1;
    if (firstBackground < 0) queue.push(job);
    else queue.splice(firstBackground, 0, job);
    pump();
  });
}
