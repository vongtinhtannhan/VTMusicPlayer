const { open } = require('node:fs/promises');

// music-metadata counts the frames of an MP3 without a Xing/Info header one small disk read at a
// time, which takes seconds to minutes per file. This walks the same frames in large blocks.
const BLOCK = 1024 * 1024;
const TAG_LOOKAHEAD = 200; // the Xing/Info/VBRI mark sits within the first frame's first bytes
const RATES = [44100, 48000, 32000];
const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const V1 = {
  1: [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  2: [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  3: [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
};
const V2 = {
  1: [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  2: [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  3: [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

/** Frame header at `at`, or null. `kind` is equal for frames that can follow each other. */
function frameAt(data, at) {
  if (at + 7 > data.length || data[at] !== 0xff || (data[at + 1] & 0xe0) !== 0xe0) return null;
  const second = data[at + 1];
  const layerBits = (second >> 1) & 3;
  if (layerBits === 0) {
    if ((second & 0xf0) !== 0xf0) return null;
    const rate = ADTS_RATES[(data[at + 2] >> 2) & 15];
    const size = ((data[at + 3] & 3) << 11) | (data[at + 4] << 3) | (data[at + 5] >> 5);
    if (!rate || size < 7) return null;
    return { size, rate, samples: 1024 * ((data[at + 6] & 3) + 1), kind: `aac${rate}` };
  }
  const version = (second >> 3) & 3; // 3: MPEG-1, 2: MPEG-2, 0: MPEG-2.5
  const bitrateIndex = data[at + 2] >> 4;
  const rateIndex = (data[at + 2] >> 2) & 3;
  if (version === 1 || rateIndex === 3 || bitrateIndex === 0 || bitrateIndex === 15) return null;
  const layer = 4 - layerBits;
  const rate = RATES[rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const bits = (version === 3 ? V1 : V2)[layer][bitrateIndex - 1] * 1000;
  const padding = (data[at + 2] >> 1) & 1;
  const samples = layer === 1 ? 384 : layer === 3 && version !== 3 ? 576 : 1152;
  const size = layer === 1
    ? (Math.floor((12 * bits) / rate) + padding) * 4
    : Math.floor((samples / 8) * bits / rate) + padding;
  return { size, rate, samples, kind: `mp${version}${layer}${rate}` };
}

/**
 * Length of an MP3 / raw AAC file in seconds, by counting its frames; null when it holds no
 * recognisable frames. With `trustHeader`, also null as soon as a Xing/Info/VBRI header is
 * found: that header already gives the length without reading the file.
 */
async function measureMpegDuration(filePath, { trustHeader = false } = {}) {
  const file = await open(filePath, 'r');
  try {
    const { size: fileSize } = await file.stat();
    const buffer = Buffer.allocUnsafe(BLOCK);
    let block = buffer.subarray(0, 0);
    let base = 0;
    /** Makes `length` bytes from `position` available; returns their offset in `block`. */
    const at = async (position, length) => {
      if (position < base || position + length > base + block.length) {
        const { bytesRead } = await file.read(buffer, 0, BLOCK, position);
        base = position;
        block = buffer.subarray(0, bytesRead);
      }
      return position - base;
    };

    let position = 0;
    for (;;) {
      const i = await at(position, 10);
      if (block.length - i < 10 || block.toString('latin1', i, i + 3) !== 'ID3') break;
      const size = (block[i + 6] & 127) << 21 | (block[i + 7] & 127) << 14 | (block[i + 8] & 127) << 7 | (block[i + 9] & 127);
      position += 10 + size + (block[i + 5] & 0x10 ? 10 : 0);
    }

    let kind = null;
    let synced = false;
    let frames = 0;
    let bytes = 0;
    let duration = 0;
    while (position + 7 <= fileSize) {
      let i = await at(position, TAG_LOOKAHEAD);
      if (block.length - i < 7) break;
      const frame = frameAt(block, i);
      if (!frame || (kind && frame.kind !== kind) || position + frame.size > fileSize) {
        synced = false;
        // Skip straight to the next byte that can start a frame.
        const next = block.indexOf(0xff, i + 1);
        position += (next < 0 ? block.length : next) - i;
        continue;
      }
      if (!synced) {
        // 0xFF bytes also occur inside audio and pictures: the next frame has to follow as well.
        const last = position + frame.size + 7 > fileSize;
        i = await at(position, frame.size + 7);
        const follows = last ? kind !== null : frameAt(block, i + frame.size)?.kind === frame.kind;
        if (!follows) {
          position++;
          continue;
        }
        synced = true;
      }
      if (!kind) {
        kind = frame.kind;
        i = await at(position, TAG_LOOKAHEAD);
        if (/Xing|Info|VBRI/.test(block.toString('latin1', i, i + Math.min(TAG_LOOKAHEAD, frame.size)))) {
          if (trustHeader) return null;
          position += frame.size; // carries no audio
          continue;
        }
      }
      frames++;
      bytes += frame.size;
      duration += frame.samples / frame.rate;
      position += frame.size;
    }
    return frames ? { duration, bitrate: (bytes * 8) / duration } : null;
  } finally {
    await file.close();
  }
}

module.exports = { measureMpegDuration };
