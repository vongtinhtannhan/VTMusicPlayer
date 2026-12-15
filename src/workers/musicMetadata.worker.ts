import { parseBlob } from 'music-metadata';
import type { BrowserMetadata, MetadataParseOptions } from '../services/metadataParser';

interface ParseRequest {
  id: number;
  blob: Blob;
  options: MetadataParseOptions;
}

interface ParseResponse {
  id: number;
  metadata?: BrowserMetadata;
  error?: string;
}

self.onmessage = (event: MessageEvent<ParseRequest>) => {
  const { id, blob, options } = event.data;
  void parseBlob(blob, {
    duration: Boolean(options.duration),
    skipCovers: Boolean(options.skipCovers),
    maxMemoryAllocation: 16 * 1024 * 1024,
    maxMetadataEntries: 10_000,
  }).then((metadata) => {
    const result: ParseResponse = {
      id,
      metadata: { common: metadata.common, format: metadata.format },
    };
    self.postMessage(result);
  }).catch((error: unknown) => {
    const result: ParseResponse = {
      id,
      error: error instanceof Error ? error.message : 'Audio metadata could not be parsed.',
    };
    self.postMessage(result);
  });
};
