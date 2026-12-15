import type { Track } from '../types';

export function formatTime(seconds: number): string {
  if (!seconds || Number.isNaN(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function formatPreciseTime(seconds: number): string {
  if (!seconds || Number.isNaN(seconds) || seconds < 0) return '00:00.00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 100);
  return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}.${ms < 10 ? '0' : ''}${ms}`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0 || Number.isNaN(bytes)) return '--';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatBitrate(bitrate?: number): string {
  if (!bitrate || bitrate <= 0 || Number.isNaN(bitrate)) return '--';
  // If bitrate is in bps (e.g. 320000, 1411200, 2822400)
  const kbps = bitrate > 10000 ? Math.round(bitrate / 1000) : Math.round(bitrate);
  return `${kbps.toLocaleString()} kbps`;
}

export function formatSampleRate(hz?: number): string {
  if (!hz || hz <= 0 || Number.isNaN(hz)) return '--';
  const khz = hz / 1000;
  return `${khz % 1 === 0 ? khz.toFixed(0) : khz.toFixed(1)} kHz`;
}

export function formatBitDepth(bits?: number): string {
  if (!bits || bits <= 0) return '--';
  if (bits === 32) return '32-bit float';
  return `${bits}-bit`;
}

export function formatChannels(channels?: number): string {
  if (!channels || channels <= 0) return 'Chưa xác định';
  if (channels === 1) return 'Mono (1.0)';
  if (channels === 2) return 'Stereo (2.0)';
  if (channels === 6) return '5.1 Surround';
  if (channels === 8) return '7.1 Surround';
  return `${channels} Kênh`;
}

export interface AudioQualityInfo {
  badge: string;
  subBadge?: string;
  label: string;
  description: string;
  colorClass: string;
  accentColor: string;
  isHiRes: boolean;
  isLossless: boolean;
}

export function getAudioQualityInfo(track?: Track | null): AudioQualityInfo {
  if (!track) {
    return {
      badge: 'AUDIO',
      label: 'Âm thanh tiêu chuẩn',
      description: 'Chưa có thông tin bài hát',
      colorClass: 'bg-white/10 text-zinc-400 border-white/10',
      accentColor: '#71717a',
      isHiRes: false,
      isLossless: false,
    };
  }

  if (track.isLiveStream) {
    return {
      badge: 'LIVE',
      subBadge: 'STREAM',
      label: 'Đài trực tuyến Live Stream',
      description: 'Truyền tải âm thanh trực tiếp 24/7',
      colorClass: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
      accentColor: '#f43f5e',
      isHiRes: false,
      isLossless: false,
    };
  }

  if (track.source === 'podcast') {
    return {
      badge: 'PODCAST',
      label: 'Podcast Kênh âm thanh',
      description: 'Chương trình phát thanh giọng nói chuẩn',
      colorClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30',
      accentColor: '#6366f1',
      isHiRes: false,
      isLossless: false,
    };
  }

  const formatUpper = track.format?.toUpperCase() || '';
  const isLosslessFormat =
    track.isLossless ||
    ['FLAC', 'ALAC', 'WAV', 'AIFF', 'APE', 'DSD', 'DSF'].includes(formatUpper) ||
    track.codec?.toUpperCase().includes('FLAC') ||
    track.codec?.toUpperCase().includes('ALAC') ||
    track.codec?.toUpperCase().includes('PCM');

  const isHiResQuality =
    Boolean(track.isHiRes) ||
    (Boolean(track.sampleRate) && track.sampleRate! > 48000) ||
    (Boolean(track.bitsPerSample) &&
      track.bitsPerSample! >= 24 &&
      Boolean(track.sampleRate) &&
      track.sampleRate! >= 48000);

  // Hi-Res Lossless
  if (isHiResQuality) {
    return {
      badge: 'HI-RES',
      subBadge: track.bitsPerSample
        ? `${track.bitsPerSample}b/${formatSampleRate(track.sampleRate)}`
        : formatSampleRate(track.sampleRate),
      label: 'Hi-Res Studio Master',
      description: 'Âm thanh độ phân giải cao: 24-bit / 48 kHz trở lên hoặc tần số lấy mẫu trên 48 kHz',
      colorClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-sm shadow-amber-500/20',
      accentColor: '#f59e0b',
      isHiRes: true,
      isLossless: true,
    };
  }

  // Standard Lossless (CD Quality 16-bit / 44.1kHz FLAC/WAV/ALAC)
  if (isLosslessFormat) {
    return {
      badge: 'LOSSLESS',
      subBadge: formatUpper || 'CD',
      label: 'Lossless Audio (CD Master)',
      description: 'Âm thanh nguyên bản không nén suy hao chuẩn đĩa CD Audio (1,411 kbps)',
      colorClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-sm shadow-emerald-500/20',
      accentColor: '#10b981',
      isHiRes: false,
      isLossless: true,
    };
  }

  // High Quality 320 kbps (MP3 / AAC HQ)
  const effectiveKbps =
    track.bitrate && track.bitrate > 10000
      ? Math.round(track.bitrate / 1000)
      : track.bitrate || 0;

  if (effectiveKbps >= 300) {
    return {
      badge: 'HQ 320K',
      subBadge: formatUpper || 'MP3',
      label: 'High Quality (320 kbps)',
      description: 'Âm thanh nén chất lượng cao nhất của định dạng MP3/AAC',
      colorClass: 'bg-purple-500/20 text-purple-300 border-purple-500/40 shadow-sm shadow-purple-500/20',
      accentColor: '#a855f7',
      isHiRes: false,
      isLossless: false,
    };
  }

  // Other audio format
  return {
    badge: formatUpper || 'AUDIO',
    subBadge: effectiveKbps > 0 ? `${effectiveKbps}k` : undefined,
    label: `${formatUpper || 'Âm thanh'} tiêu chuẩn`,
    description: 'Âm thanh nén tiêu chuẩn tối ưu dung lượng',
    colorClass: 'bg-white/10 text-zinc-300 border-white/10',
    accentColor: '#94a3b8',
    isHiRes: false,
    isLossless: false,
  };
}

export function formatAudioSummary(track?: Track | null): string {
  if (!track) return '';
  if (track.isLiveStream) return 'Đài trực tuyến Live Stream';
  if (track.source === 'podcast') return 'Tập tin Podcast RSS';

  const parts: string[] = [];

  // Format / Codec
  if (track.format) {
    parts.push(track.format.toUpperCase());
  }

  // Bit depth & Sample rate
  if (track.bitsPerSample && track.sampleRate) {
    parts.push(`${track.bitsPerSample}-bit / ${formatSampleRate(track.sampleRate)}`);
  } else if (track.sampleRate) {
    parts.push(formatSampleRate(track.sampleRate));
  } else if (track.bitsPerSample) {
    parts.push(`${track.bitsPerSample}-bit`);
  }

  // Bitrate
  if (track.bitrate) {
    parts.push(formatBitrate(track.bitrate));
  }

  // File size
  if (track.size) {
    parts.push(formatFileSize(track.size));
  }

  return parts.join(' • ');
}
