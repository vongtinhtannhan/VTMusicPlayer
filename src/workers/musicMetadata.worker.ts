import { parseBlob, parseBuffer, type IOptions } from 'music-metadata';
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

/** Counting the frames of an MP3 / AAC without a length header needs thousands of small reads: do it in memory. */
const IN_MEMORY_LIMIT = 128 * 1024 * 1024;

async function parse(blob: Blob, options: IOptions) {
  const isMpeg = /\.(mp3|aac)$/i.test(blob instanceof File ? blob.name : '') || /^audio\/(mpeg|aac)$/.test(blob.type);
  if (!options.duration || !isMpeg || blob.size > IN_MEMORY_LIMIT) return parseBlob(blob, options);
  return parseBuffer(new Uint8Array(await blob.arrayBuffer()), { mimeType: blob.type || undefined, size: blob.size }, options);
}

self.onmessage = (event: MessageEvent<ParseRequest>) => {
  const { id, blob, options } = event.data;
  void parse(blob, {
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
