import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { beginLoading } from '../../stores/useLoadingTasks';
import { createPortal } from 'react-dom';
import {
  X,
  Activity,
  Cpu,
  HardDrive,
  Radio,
  Sliders,
  Volume2,
  Clock,
  Sparkles,
  Layers,
  FileCode,
  Music,
} from 'lucide-react';
import type { Track } from '../../types';
import {
  formatBitrate,
  formatSampleRate,
  formatBitDepth,
  formatFileSize,
  formatPreciseTime,
  formatChannels,
  getAudioQualityInfo,
} from '../../utils/format';
import { MetadataService } from '../../services/metadataService';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useTrackCoverUrl } from '../../utils/trackMedia';
import { useQueueStore } from '../../stores/useQueueStore';
import { AudioRouteDetails } from './AudioOutputModal';
import { QualityCheckPanel } from './QualityCheckPanel';
import { QualityService, type QualityResult } from '../../services/qualityService';

const subscribeQuality = (listener: () => void) => QualityService.subscribe(listener);

/**
 * The tip under the specs. A lossless container only proves the encoded data is kept intact,
 * not that the source was lossless, so it follows the lossless check once there is one.
 */
function qualityTip(info: { isHiRes: boolean; isLossless: boolean }, result: QualityResult | null): string {
  if (result?.kind === 'report') {
    switch (result.verdict) {
      case 'transcoded':
        return 'Định dạng lossless chỉ giữ nguyên dữ liệu được đưa vào nó. Kết quả kiểm tra cho thấy bài này được tạo từ một bản nén (MP3/AAC), nên phần âm cao đã mất ở bản nén không thể lấy lại, dù file vẫn là FLAC/WAV.';
      case 'fakeHiRes':
        return 'Tần số lấy mẫu cao không tự tạo ra âm thanh mới. Bài này được upsample từ bản 44.1/48 kHz, nên không có nội dung siêu âm nào: nghe tương đương bản CD nhưng tốn dung lượng hơn.';
      case 'fakeBitDepth':
        return 'File khai báo 24-bit nhưng chỉ chứa dữ liệu 16-bit; các bit còn lại là số 0 đệm thêm, không thêm chi tiết hay dải động nào so với bản 16-bit.';
      case 'suspect':
        return 'Kết quả kiểm tra có điểm đáng ngờ nhưng chưa đủ để kết luận. Hay gặp nhất là bản đã được resample từ 48 kHz về 44.1 kHz, vẫn là lossless; xem các dòng bằng chứng ở trên để biết thêm.';
      case 'genuine':
        return info.isHiRes
          ? 'Kiểm tra cho thấy bài này có nội dung vượt ngoài dải CD: đúng là bản Hi-Res, lưu giữ các hài âm siêu âm của nhạc cụ.'
          : 'Kiểm tra cho thấy phổ của bài vượt quá vùng mọi codec nén cắt bỏ: đây là bản lossless thật, giữ trọn dữ liệu từ bản master.';
      case 'inconclusive':
        break;
    }
  }
  if (info.isLossless || info.isHiRes) {
    return 'Định dạng lossless giữ nguyên vẹn mọi dữ liệu được mã hóa vào nó, nhưng không chứng minh nguồn gốc: một bản MP3 chuyển sang FLAC vẫn là FLAC. Bấm "Kiểm tra" ở trên để biết bài này có thật là lossless không.';
  }
  if (result?.kind === 'lossy') {
    return 'Đây là định dạng nén suy hao: dung lượng nhẹ, tải nhanh, đổi lại một phần âm cao đã bị lược bỏ khi mã hóa.';
  }
  return 'Định dạng âm thanh này được tối ưu hóa dung lượng nhẹ để tải nhanh, nhưng vẫn đảm bảo trải nghiệm nghe mượt mà qua bộ cân bằng 10-band Equalizer.';
}

interface AudioSpecsModalProps {
  track: Track | null;
  isOpen: boolean;
  onClose: () => void;
}

export const AudioSpecsModal: React.FC<AudioSpecsModalProps> = ({ track, isOpen, onClose }) => {
  const [currentTrackData, setCurrentTrackData] = useState<Track | null>(track);
  const [checking, setChecking] = useState(false);
  const applyEnrichment = useLibraryStore((s) => s.applyEnrichment);
  const playingTrackId = useQueueStore((s) => s.currentTrack?.id);
  const coverUrl = useTrackCoverUrl(isOpen ? currentTrackData : null, 144);
  const checkResult = useSyncExternalStore(subscribeQuality, () =>
    QualityService.canCheck(currentTrackData) ? QualityService.lookup(currentTrackData) : null,
  );

  useEffect(() => {
    if (!isOpen || !track) return;
    let current = true;
    setCurrentTrackData(track);
    if (MetadataService.needsEnrichment(track)) {
      MetadataService.enrichTrack(track, { priority: true }).then((enriched) => {
        if (current && enriched !== track) {
          setCurrentTrackData(enriched);
          // Merge only the enriched fields into the live record (not the whole stale snapshot).
          void applyEnrichment(track.id, track, enriched).catch(() => {});
        }
      });
    }
    return () => { current = false; };
  }, [isOpen, track, applyEnrichment]);

  if (!isOpen || !currentTrackData) return null;

  const qualityInfo = getAudioQualityInfo(currentTrackData);

  // Approximate dynamic range based on bits per sample
  const dynamicRange = currentTrackData.bitsPerSample
    ? `${currentTrackData.bitsPerSample * 6} dB`
    : currentTrackData.isLossless
    ? 'Chưa xác định'
    : 'Nén suy hao (Lossy)';

  // Frequency response estimation
  const maxFrequency = currentTrackData.sampleRate
    ? `${(currentTrackData.sampleRate / 2000).toFixed(0)} kHz`
    : 'Chưa xác định';

  return createPortal(
    <div
      onClick={onClose}
      role="dialog" aria-modal="true" aria-label="Thông số âm thanh" tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {track?.source === 'local' && (
          <button type="button" disabled={checking} className="self-end px-4 py-2 text-xs text-zinc-300 underline"
            onClick={async () => {
              const done = beginLoading('Đang đọc thông số âm thanh…');
              setChecking(true);
              try {
                const current = currentTrackData;
                const enriched = await MetadataService.enrichTrack(current, { force: true, priority: true });
                if (enriched !== current) {
                  setCurrentTrackData(enriched);
                  await applyEnrichment(current.id, current, enriched);
                }
              } catch {
                // Library persistence errors are surfaced by the library store.
              } finally {
                setChecking(false);
                done();
              }
            }}>
            {checking ? 'Đang đọc…' : 'Đọc lại thông số'}
          </button>
        )}
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/5 flex items-center justify-between bg-zinc-900/40">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-rose-500/20 text-rose-400">
              <Activity size={18} />
            </div>
            <div>
              <h3 className="font-bold text-sm text-white">Thông số Kỹ Thuật Âm Thanh</h3>
              <p className="text-[11px] text-zinc-400">Phân tích định dạng, bitrate, tần số lấy mẫu & dung lượng</p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {playingTrackId === currentTrackData.id && <AudioRouteDetails track={currentTrackData} />}
          {/* Track Summary & Quality Banner */}
          <div className="p-4 rounded-2xl bg-gradient-to-br from-zinc-900 to-zinc-900/60 border border-white/10 flex items-center gap-4 relative overflow-hidden">
            {/* Ambient Corner Glow */}
            <div
              className="absolute -right-10 -bottom-10 w-40 h-40 rounded-full blur-3xl opacity-20 pointer-events-none"
              style={{ backgroundColor: qualityInfo.accentColor }}
            />

            <div className="w-16 h-16 rounded-xl overflow-hidden bg-zinc-800 border border-white/10 shrink-0 shadow-lg flex items-center justify-center">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt={currentTrackData.album}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Music size={26} className="text-zinc-600" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span
                  className={`text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full border ${qualityInfo.colorClass}`}
                >
                  {qualityInfo.badge}
                </span>
                {qualityInfo.subBadge && (
                  <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-white/10 text-zinc-300">
                    {qualityInfo.subBadge}
                  </span>
                )}
                {currentTrackData.isLiveStream && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/30">
                    LIVE STREAM
                  </span>
                )}
              </div>
              <h4 className="font-bold text-sm text-white truncate">{currentTrackData.title}</h4>
              <p className="text-xs text-zinc-400 truncate">
                {currentTrackData.artist} {currentTrackData.album ? `• ${currentTrackData.album}` : ''}
              </p>
            </div>
          </div>

          {/* Technical Specs Cards Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {/* Format & Codec */}
            <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5 flex flex-col justify-between">
              <div className="flex items-center gap-2 text-zinc-400 text-[11px] mb-1 font-medium">
                <FileCode size={14} className="text-rose-400" />
                <span>Định dạng</span>
              </div>
              <div>
                <p className="text-base font-bold font-mono text-white">
                  {currentTrackData.format?.toUpperCase() || 'AUDIO'}
                </p>
                <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                  {currentTrackData.codec || currentTrackData.format || 'Standard Audio'}
                </p>
              </div>
            </div>

            {/* Bitrate */}
            <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5 flex flex-col justify-between">
              <div className="flex items-center gap-2 text-zinc-400 text-[11px] mb-1 font-medium">
                <Activity size={14} className="text-amber-400" />
                <span>Tốc độ bit (Bitrate)</span>
              </div>
              <div>
                <p className="text-base font-bold font-mono text-white">
                  {formatBitrate(currentTrackData.bitrate)}
                </p>
                <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                  {currentTrackData.isLossless
                    ? currentTrackData.isHiRes || (currentTrackData.bitrate && currentTrackData.bitrate > 1000000)
                      ? 'Băng thông phòng thu Hi-Res Master'
                      : 'Chất lượng đĩa CD Lossless Audio'
                    : currentTrackData.bitrate && currentTrackData.bitrate >= 300000
                    ? 'Chuẩn MP3 / AAC cao cấp (320 kbps)'
                    : currentTrackData.bitrate && currentTrackData.bitrate >= 192000
                    ? 'Chuẩn MP3 tiêu chuẩn (192-256k)'
                    : 'Băng thông nén phổ thông'}
                </p>
              </div>
            </div>

            {/* Sample Rate (kHz) */}
            <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5 flex flex-col justify-between">
              <div className="flex items-center gap-2 text-zinc-400 text-[11px] mb-1 font-medium">
                <Cpu size={14} className="text-emerald-400" />
                <span>Tần số lấy mẫu</span>
              </div>
              <div>
                <p className="text-base font-bold font-mono text-white">
                  {formatSampleRate(currentTrackData.sampleRate)}
                </p>
                <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                  {currentTrackData.sampleRate && currentTrackData.sampleRate >= 88200
                    ? 'Độ phân giải siêu cao'
                    : currentTrackData.sampleRate === 44100
                    ? 'Chuẩn đĩa CD (Red Book)'
                    : currentTrackData.sampleRate === 48000
                    ? 'Chuẩn âm thanh Video / Studio'
                    : 'Tần số lấy mẫu chuẩn'}
                </p>
              </div>
            </div>

            {/* File Size */}
            <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5 flex flex-col justify-between">
              <div className="flex items-center gap-2 text-zinc-400 text-[11px] mb-1 font-medium">
                <HardDrive size={14} className="text-cyan-400" />
                <span>Dung lượng tệp</span>
              </div>
              <div>
                <p className="text-base font-bold font-mono text-white">
                  {formatFileSize(currentTrackData.size)}
                </p>
                <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                  {currentTrackData.size ? `${currentTrackData.size.toLocaleString()} bytes` : 'Bộ nhớ đệm trực tuyến'}
                </p>
              </div>
            </div>

            {/* Bit Depth */}
            <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5 flex flex-col justify-between">
              <div className="flex items-center gap-2 text-zinc-400 text-[11px] mb-1 font-medium">
                <Layers size={14} className="text-purple-400" />
                <span>Độ sâu bít (Depth)</span>
              </div>
              <div>
                <p className="text-base font-bold font-mono text-white">
                  {formatBitDepth(currentTrackData.bitsPerSample)}
                </p>
                <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                  Dải động: {dynamicRange}
                </p>
              </div>
            </div>

            {/* Channels */}
            <div className="p-3.5 rounded-2xl bg-zinc-900/50 border border-white/5 flex flex-col justify-between">
              <div className="flex items-center gap-2 text-zinc-400 text-[11px] mb-1 font-medium">
                <Volume2 size={14} className="text-indigo-400" />
                <span>Kênh âm thanh</span>
              </div>
              <div>
                <p className="text-base font-bold text-white">
                  {formatChannels(currentTrackData.channels)}
                </p>
                <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                  Dải tần: 20Hz - {maxFrequency}
                </p>
              </div>
            </div>
          </div>

          {/* Source & Hardware Info */}
          <div className="p-4 rounded-2xl bg-zinc-900/30 border border-white/5 space-y-2 text-xs">
            <div className="flex items-center justify-between text-zinc-300">
              <span className="text-zinc-400 flex items-center gap-1.5">
                <Clock size={13} className="text-zinc-500" /> Thời lượng chính xác:
              </span>
              <span className="font-mono font-medium text-white">{formatPreciseTime(currentTrackData.duration)}</span>
            </div>

            <div className="flex items-center justify-between text-zinc-300">
              <span className="text-zinc-400 flex items-center gap-1.5">
                <Radio size={13} className="text-zinc-500" /> Nguồn phát (Source):
              </span>
              <span className="font-medium text-white">
                {currentTrackData.source === 'local'
                  ? 'Tệp cục bộ trên máy tính (Local File)'
                  : currentTrackData.source === 'subsonic'
                  ? 'Máy chủ Subsonic / Navidrome Stream'
                  : currentTrackData.source === 'radio'
                  ? 'Đài phát thanh Internet Radio trực tiếp'
                  : 'Kênh âm thanh Podcast RSS'}
              </span>
            </div>

            <div className="flex items-center justify-between text-zinc-300">
              <span className="text-zinc-400 flex items-center gap-1.5">
                <Sparkles size={13} className="text-zinc-500" /> Đánh giá chất lượng:
              </span>
              <span className="font-semibold text-white">{qualityInfo.label}</span>
            </div>
          </div>

          {/* Lossless check: is the file really what its format claims? */}
          <QualityCheckPanel track={currentTrackData} />

          {/* Audiophile Tip */}
          <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200/90 leading-relaxed">
            <span className="font-bold text-amber-400 mr-1.5">💡 Bạn có biết:</span>
            {qualityTip(qualityInfo, checkResult)}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-white/5 flex justify-end bg-zinc-900/40">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
