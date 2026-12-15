import { QualityAnalyzer } from '../services/quality/analyzer';

self.onmessage = (event: MessageEvent<{
  channels: Float32Array[]; sampleRate: number; declaredBits: number | null; spectrogram: boolean;
}>) => {
  const { channels, sampleRate, declaredBits, spectrogram } = event.data;
  try {
    const analyzer = new QualityAnalyzer(channels, sampleRate, declaredBits, spectrogram);
    let lastProgress = performance.now();
    while (analyzer.step(14) < 1) {
      if (performance.now() - lastProgress >= 100) {
        self.postMessage({ progress: analyzer.progress });
        lastProgress = performance.now();
      }
    }
    const measured = analyzer.finish();
    const transfers = measured.spectrogram ? [measured.spectrogram.cells.buffer] : [];
    self.postMessage({ measured }, { transfer: transfers });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
