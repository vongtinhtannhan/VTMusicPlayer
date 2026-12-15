// Runs the loudness meter in a Web Worker (see workers/loudnessMeter.worker.ts). Where no worker
// can be started, it measures on this thread in small slices that leave room for input and paint.
import { LoudnessMeter, type LoudnessResult } from './ebur128';
import { createMeterWorker } from './createMeterWorker';

interface MeterResponse {
  id: number;
  result?: LoudnessResult;
  error?: string;
}

/** The samples were handed to a worker that then failed; they are gone, so measure again later. */
export class MeterWorkerLost extends Error {}

const METER_TIMEOUT_MS = 120_000;
let worker: Worker | null = null;
let workerUnavailable = false;
let nextId = 1;
const pending = new Map<number, { resolve: (result: LoudnessResult) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();

function failAll(error: Error) {
  for (const job of pending.values()) {
    clearTimeout(job.timer);
    job.reject(error);
  }
  pending.clear();
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker | null {
  if (worker || workerUnavailable) return worker;
  try {
    const created = createMeterWorker();
    created.onmessage = (event: MessageEvent<MeterResponse>) => {
      const job = pending.get(event.data.id);
      if (!job) return;
      pending.delete(event.data.id);
      clearTimeout(job.timer);
      if (event.data.result) job.resolve(event.data.result);
      else job.reject(new MeterWorkerLost(event.data.error || 'Loudness meter returned no result.'));
    };
    created.onerror = (event) => {
      event.preventDefault();
      failAll(new MeterWorkerLost(event.message || 'Loudness meter worker crashed.'));
    };
    created.onmessageerror = () => failAll(new MeterWorkerLost('Could not read the loudness meter response.'));
    worker = created;
  } catch {
    workerUnavailable = true;
  }
  return worker;
}

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function measureHere(sampleRate: number, channels: Float32Array[]): Promise<LoudnessResult> {
  const meter = new LoudnessMeter(sampleRate, channels.length);
  const length = channels[0]?.length ?? 0;
  const step = sampleRate * 2;
  for (let at = 0; at < length; at += step) {
    meter.process(channels, at, Math.min(length, at + step));
    await yieldToUi();
  }
  return meter.result();
}

/**
 * Integrated loudness of the given channels. The arrays are transferred to the worker (their
 * buffers are detached afterwards), so the caller must not use them again.
 */
export function measureLoudness(sampleRate: number, channels: Float32Array[]): Promise<LoudnessResult> {
  const target = getWorker();
  if (!target) return measureHere(sampleRate, channels);
  const id = nextId++;
  return new Promise<LoudnessResult>((resolve, reject) => {
    const timer = setTimeout(() => failAll(new MeterWorkerLost('Loudness measurement timed out.')), METER_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    try {
      // Transfer, not copy: the decoded PCM can be hundreds of megabytes.
      const buffers = [...new Set(channels.map((channel) => channel.buffer))];
      target.postMessage({ id, sampleRate, channels }, buffers);
    } catch {
      // Nothing was sent: measure here instead.
      pending.delete(id);
      clearTimeout(timer);
      measureHere(sampleRate, channels).then(resolve, reject);
    }
  });
}
