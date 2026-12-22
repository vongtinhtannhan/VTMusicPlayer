const { parentPort } = require('node:worker_threads');
const { stat } = require('node:fs/promises');
const path = require('node:path');
const { measureMpegDuration } = require('./mpeg-duration.cjs');

const parser = import('music-metadata');
const MPEG_FILE = /\.(mp3|aac)$/i;

/** Tags and format of one file, with its length even when no header states it. */
async function parseTrack(parseFile, filePath, options) {
  if (!MPEG_FILE.test(path.extname(filePath))) return parseFile(filePath, { ...options, duration: true });
  // `duration: true` would count the frames of these files one small read at a time.
  const parsed = await parseFile(filePath, { ...options, duration: false });
  const { format } = parsed;
  if (!/^(MPEG|ADTS)/.test(format.container ?? '')) {
    return format.duration ? parsed : parseFile(filePath, { ...options, duration: true });
  }
  // "CBR" may only be a guess from the first frames, which is wrong for some VBR files.
  if (format.duration && format.codecProfile !== 'CBR') return parsed;
  const measured = await measureMpegDuration(filePath, { trustHeader: Boolean(format.duration) });
  return measured ? { ...parsed, format: { ...format, ...measured } } : parsed;
}

parentPort.on('message', async ({ filePath, loudnessOnly }) => {
  try {
    const before = await stat(filePath);
    const { parseFile } = await parser;
    const options = {
      skipCovers: loudnessOnly,
      maxMemoryAllocation: 16 * 1024 * 1024,
      maxMetadataEntries: 10_000,
    };
    const parsed = await (loudnessOnly
      ? parseFile(filePath, { ...options, duration: false })
      : parseTrack(parseFile, filePath, options)
    ).catch((error) => {
      if (!loudnessOnly) throw error;
      return null;
    });
    const after = await stat(filePath);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      throw new Error('Audio file changed during metadata parsing');
    }
    if (loudnessOnly) {
      const common = parsed?.common;
      const trackGain = common?.replaygain_track_gain?.dB;
      const tags = Number.isFinite(trackGain) ? {
        tagTrackGain: trackGain,
        tagTrackPeak: common.replaygain_track_peak?.ratio,
        tagAlbumGain: common.replaygain_album_gain?.dB,
        tagAlbumPeak: common.replaygain_album_peak?.ratio,
      } : null;
      parentPort.postMessage({ size: after.size, tags, parsed: Boolean(parsed) });
      return;
    }
    const { common, format } = parsed;
    const picture = common.picture?.find(({ data }) => data.byteLength <= 2 * 1024 * 1024);
    const limit = (value) => typeof value === 'string' ? value.slice(0, 2048) : undefined;
    parentPort.postMessage({
      size: after.size, mtimeMs: after.mtimeMs, ctimeMs: after.ctimeMs,
      metadata: {
        common: {
          title: limit(common.title), artist: limit(common.artist ?? common.artists?.[0]),
          album: limit(common.album), year: common.year, track: { no: common.track.no },
          genre: common.genre?.slice(0, 1).map(limit),
          picture: picture ? [{ format: limit(picture.format), data: picture.data.slice() }] : undefined,
        },
        format: {
          container: limit(format.container), codec: limit(format.codec), duration: format.duration,
          sampleRate: format.sampleRate, bitsPerSample: format.bitsPerSample,
          numberOfChannels: format.numberOfChannels, bitrate: format.bitrate, lossless: format.lossless,
        },
      },
    });
  } catch {
    parentPort.postMessage(null);
  }
});
