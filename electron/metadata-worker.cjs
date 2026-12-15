const { parentPort } = require('node:worker_threads');
const { stat } = require('node:fs/promises');

const parser = import('music-metadata');

parentPort.on('message', async ({ filePath, loudnessOnly }) => {
  try {
    const before = await stat(filePath);
    const { parseFile } = await parser;
    const parsed = await parseFile(filePath, {
      duration: !loudnessOnly,
      skipCovers: loudnessOnly,
      maxMemoryAllocation: 16 * 1024 * 1024,
      maxMetadataEntries: 10_000,
    }).catch((error) => {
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
