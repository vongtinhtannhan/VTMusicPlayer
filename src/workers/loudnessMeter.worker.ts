// EBU R128 measurement of decoded audio, off the UI thread. The renderer decodes (decodeAudioData
// already runs off-thread) and transfers each channel's samples here without copying them.
import { LoudnessMeter, type LoudnessResult } from '../services/loudness/ebur128';

export interface MeterRequest {
  id: number;
  sampleRate: number;
  channels: Float32Array[];
}

export interface MeterResponse {
  id: number;
  result?: LoudnessResult;
  error?: string;
}

self.onmessage = (event: MessageEvent<MeterRequest>) => {
  const { id, sampleRate, channels } = event.data;
  try {
    const meter = new LoudnessMeter(sampleRate, channels.length);
    meter.process(channels);
    self.postMessage({ id, result: meter.result() } satisfies MeterResponse);
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies MeterResponse);
  }
};
