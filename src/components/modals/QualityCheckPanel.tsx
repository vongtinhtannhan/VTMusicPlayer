import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AudioWaveform, Library, ScanSearch, Square } from 'lucide-react';
import { LoadingStatus } from '../ui/LoadingStatus';
import type { Track } from '../../types';
import { QualityService, type QualityResult } from '../../services/qualityService';
import type { Confidence, Evidence, EvidenceStatus, Verdict } from '../../services/quality/verdict';
import type { Spectrogram, SpectrumPoint } from '../../services/quality/analyzer';
import { useLibraryStore } from '../../stores/useLibraryStore';

export const VERDICT_LABELS: Record<Verdict, string> = {
  genuine: 'Lossless thật',
  suspect: 'Đáng ngờ',
  transcoded: 'Chuyển từ nhạc nén (MP3/AAC)',
  fakeHiRes: 'Hi-Res giả (upsample)',
  fakeBitDepth: 'Độ sâu bit giả',
  inconclusive: 'Không đủ dữ liệu để kết luận',
};

const VERDICT_NOTES: Record<Verdict, string> = {
  genuine: 'Nội dung vượt quá vùng mà mọi codec nén thông dụng cắt bỏ, không thấy dấu vết nén.',
  suspect: 'Có điểm bất thường nhưng chưa đủ để khẳng định là bản chuyển từ nhạc nén (thường gặp: bản resample 48 → 44.1 kHz).',
  transcoded: 'Phổ có "nắp" cố định đúng vùng các encoder MP3/AAC cắt, kèm dấu vết nén: file lossless này được tạo từ nguồn nén.',
  fakeHiRes: 'File khai báo tần số mẫu cao nhưng không có nội dung nào trên 20–24 kHz: được upsample từ bản 44.1/48 kHz.',
  fakeBitDepth: 'File khai báo 24-bit nhưng mẫu chỉ dùng 16 bit, phần còn lại là số 0 đệm thêm.',
  inconclusive: 'Bài quá ngắn, quá nhỏ hoặc quá ít âm cao để phán đoán. Đây không phải kết quả "đạt".',
};

const VERDICT_STYLES: Record<Verdict, string> = {
  genuine: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  suspect: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  transcoded: 'bg-red-500/15 text-red-300 border-red-500/30',
  fakeHiRes: 'bg-red-500/15 text-red-300 border-red-500/30',
  fakeBitDepth: 'bg-red-500/15 text-red-300 border-red-500/30',
  inconclusive: 'bg-zinc-700/40 text-zinc-300 border-white/10',
};

const CONFIDENCE_LABELS: Record<Confidence, string> = { low: 'độ tin cậy thấp', medium: 'độ tin cậy trung bình', high: 'độ tin cậy cao' };

const STATUS_MARK: Record<EvidenceStatus, { mark: string; className: string; label: string }> = {
  pass: { mark: '✓', className: 'text-emerald-400', label: 'đạt' },
  warn: { mark: '!', className: 'text-amber-400', label: 'cảnh báo' },
  fail: { mark: '✗', className: 'text-red-400', label: 'không đạt' },
  info: { mark: 'i', className: 'text-sky-400', label: 'thông tin' },
  notMeasured: { mark: '–', className: 'text-zinc-500', label: 'không đo được' },
};

const kHz = (hz: number) => `${(hz / 1000).toFixed(1)} kHz`;

function describeEvidence(e: Evidence, declaredBits: number | null): { title: string; value: string; note: string } {
  const v = e.value;
  switch (e.id) {
    case 'cutoff':
      return {
        title: 'Tần số cao nhất có nội dung',
        value: v === null ? '—' : kHz(v),
        note: e.status === 'pass' ? 'vượt vùng mọi codec nén cắt (> 21.5 kHz)'
          : e.status === 'fail' ? 'nằm đúng vùng MP3/AAC cắt (16–20.5 kHz), kèm vách đứng'
            : 'dưới 21.5 kHz: có thể do bản thu, có thể do nén',
      };
    case 'slope':
      return {
        title: 'Độ dốc tại điểm cắt',
        value: v === null ? '—' : `${v.toFixed(0)} dB`,
        note: e.status === 'fail' ? 'vách đứng như bộ lọc của encoder' : 'giảm dần tự nhiên',
      };
    case 'stability':
      return {
        title: 'Điểm cắt thay đổi theo nhạc',
        value: v === null ? '—' : `±${v.toFixed(0)} Hz`,
        note: e.status === 'fail' ? 'cố định suốt bài: "nắp" của encoder' : 'di chuyển theo nội dung, như bản thu thật',
      };
    case 'holes':
      return {
        title: 'Lỗ phổ trên 12 kHz',
        value: v === null ? '—' : `${(v * 100).toFixed(0)}% khung`,
        note: e.status === 'pass' ? 'không đáng kể' : 'encoder bỏ cả dải tần từng khung khi thiếu bitrate',
      };
    case 'stereoField':
      return {
        title: 'Stereo dải cao bị gộp',
        value: v === null ? '—' : `${v.toFixed(1)} dB`,
        note: e.status === 'pass' ? 'stereo ở dải cao bình thường' : 'âm cao bị gộp về mono (joint stereo của nhạc nén)',
      };
    case 'channelSymmetry':
      return {
        title: 'Chênh điểm cắt trái/phải',
        value: v === null ? '—' : `${v.toFixed(0)} Hz`,
        note: e.status === 'warn' ? 'hai kênh bị cắt ở hai mức khác nhau' : 'hai kênh đồng đều',
      };
    case 'bitDepth':
      return {
        title: 'Độ sâu bit thực',
        value: v === null ? '—' : `${v} / ${declaredBits ?? '?'} bit`,
        note: e.status === 'fail' ? 'file 24-bit nhưng chỉ chứa dữ liệu 16-bit'
          : e.status === 'warn' ? 'dùng ít bit hơn khai báo'
            : e.status === 'notMeasured' ? 'mẫu không phải số nguyên (file float hoặc đã xử lý)' : 'dùng đủ số bit khai báo',
      };
    case 'quietLevel':
      return { title: 'Mức đoạn yên nhất (5%)', value: v === null ? '—' : `${v.toFixed(0)} dBFS`, note: 'chỉ để tham khảo' };
    case 'hiRes':
      return {
        title: 'Nội dung Hi-Res (trên 24 kHz)',
        value: v === null ? '—' : `${v.toFixed(0)} dB`,
        note: e.status === 'pass' ? 'có nội dung trên 24 kHz' : 'không có gì trên 20–24 kHz: upsample',
      };
  }
}

const SpectrumChart: React.FC<{ points: SpectrumPoint[]; topHz: number; cutoffHz: number | null }> = ({ points, topHz, cutoffHz }) => {
  const W = 600, H = 150;
  const x = (hz: number) => (Math.log(hz / 20) / Math.log(topHz / 20)) * W;
  const y = (db: number) => (-Math.max(-120, db) / 120) * (H - 14) + 4;
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.hz).toFixed(1)},${y(p.db).toFixed(1)}`).join(' ');
  const ticks = [100, 1000, 10000, 16000, 20000, 40000].filter((hz) => hz < topHz);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-36" role="img" aria-label="Phổ trung bình">
      <rect x={x(16000)} width={Math.max(0, x(Math.min(20500, topHz)) - x(16000))} y={0} height={H} fill="rgba(239,68,68,0.08)" />
      <text x={x(16000) + 3} y={12} fontSize="9" fill="rgba(248,113,113,0.7)">vùng cắt MP3/AAC</text>
      {ticks.map((hz) => (
        <g key={hz}>
          <line x1={x(hz)} x2={x(hz)} y1={0} y2={H} stroke="rgba(255,255,255,0.06)" />
          <text x={x(hz) + 2} y={H - 3} fontSize="9" fill="rgba(255,255,255,0.4)">{hz >= 1000 ? `${hz / 1000}k` : hz}</text>
        </g>
      ))}
      {[-30, -60, -90].map((db) => (
        <g key={db}>
          <line x1={0} x2={W} y1={y(db)} y2={y(db)} stroke="rgba(255,255,255,0.05)" />
          <text x={2} y={y(db) - 2} fontSize="8" fill="rgba(255,255,255,0.3)">{db} dB</text>
        </g>
      ))}
      <path d={path} fill="none" stroke="rgb(129,140,248)" strokeWidth="1.5" />
      {cutoffHz !== null && (
        <g>
          <line x1={x(cutoffHz)} x2={x(cutoffHz)} y1={0} y2={H} stroke="rgb(251,113,133)" strokeDasharray="3 3" />
          <text x={x(cutoffHz) - 4} y={24} fontSize="9" fill="rgb(251,113,133)" textAnchor="end">cắt {kHz(cutoffHz)}</text>
        </g>
      )}
    </svg>
  );
};

/** Colour map: black → indigo → magenta → orange → yellow. */
function heat(v: number): [number, number, number] {
  const stops: [number, number, number, number][] = [
    [0, 0, 0, 0], [0.35, 49, 46, 129], [0.6, 190, 24, 93], [0.8, 249, 115, 22], [1, 253, 230, 138],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [p1, r1, g1, b1] = stops[i];
    const [p0, r0, g0, b0] = stops[i - 1];
    if (v <= p1) {
      const t = (v - p0) / (p1 - p0);
      return [r0 + (r1 - r0) * t, g0 + (g1 - g0) * t, b0 + (b1 - b0) * t];
    }
  }
  return [253, 230, 138];
}

const SpectrogramView: React.FC<{ map: Spectrogram; cutoffTrack: number[] }> = ({ map, cutoffTrack }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(map.cols, map.rows);
    for (let row = 0; row < map.rows; row++) {
      for (let col = 0; col < map.cols; col++) {
        const [r, g, b] = heat(map.cells[row * map.cols + col] / 255);
        const o = ((map.rows - 1 - row) * map.cols + col) * 4;
        image.data[o] = r; image.data[o + 1] = g; image.data[o + 2] = b; image.data[o + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    // The per-moment cutoff, on top: flat for a codec lid, ragged for a real recording.
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    let drawing = false;
    cutoffTrack.forEach((hz, col) => {
      if (!hz) { drawing = false; return; }
      const yPos = map.rows - (hz / map.topHz) * map.rows;
      if (drawing) ctx.lineTo(col + 0.5, yPos); else ctx.moveTo(col + 0.5, yPos);
      drawing = true;
    });
    ctx.stroke();
  }, [map, cutoffTrack]);
  return (
    <div className="relative">
      <canvas
        ref={canvas}
        width={map.cols}
        height={map.rows}
        className="w-full h-36 rounded-lg [image-rendering:pixelated]"
        aria-label="Phổ theo thời gian, đường trắng là điểm cắt từng thời điểm"
        role="img"
      />
      <span className="absolute top-1 left-1.5 text-[9px] text-white/60">{kHz(map.topHz)}</span>
      <span className="absolute bottom-1 left-1.5 text-[9px] text-white/60">0 Hz</span>
    </div>
  );
};

const subscribe = (listener: () => void) => QualityService.subscribe(listener);

const BatchSection: React.FC = () => {
  const tracks = useLibraryStore((s) => s.tracks);
  const local = useMemo(() => tracks.filter((track) => QualityService.canCheck(track)), [tracks]);
  const batch = useSyncExternalStore(subscribe, QualityService.getBatch);
  const summaryStore = useMemo(() => QualityService.trackSummary(local), [local]);
  const summary = useSyncExternalStore(summaryStore.subscribe, summaryStore.getSnapshot);
  const checked = Object.values(summary).reduce((a, b) => a + (b ?? 0), 0);
  if (local.length === 0) return null;
  return (
    <div className="rounded-xl border border-white/5 bg-zinc-900/40 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
          <Library size={13} className="text-zinc-400" /> Cả thư viện: đã kiểm tra {checked}/{local.length} bài
        </span>
        {batch.running ? (
          <button onClick={() => QualityService.cancelBatch()} className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-zinc-800 text-zinc-200 hover:bg-zinc-700">
            <Square size={11} /> Dừng
          </button>
        ) : (
          <button
            onClick={() => void QualityService.runBatch(local)}
            disabled={checked >= local.length}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-zinc-800 text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
          >
            <ScanSearch size={11} /> Kiểm tra các bài còn lại
          </button>
        )}
      </div>
      {batch.running && (
        <div className="space-y-1">
          <div className="h-1 rounded-full bg-white/5 overflow-hidden">
            <div className="h-full bg-indigo-400 transition-all" style={{ width: `${batch.total ? (batch.done / batch.total) * 100 : 0}%` }} />
          </div>
          <div className="text-[10px] text-zinc-500 truncate">{batch.done}/{batch.total} · {batch.current}</div>
        </div>
      )}
      {checked > 0 && (
        <div className="flex flex-wrap gap-1.5 text-[10px]">
          {(Object.keys(VERDICT_LABELS) as Verdict[]).filter((v) => summary[v]).map((v) => (
            <span key={v} className={`px-2 py-0.5 rounded-full border ${VERDICT_STYLES[v]}`}>{VERDICT_LABELS[v]}: {summary[v]}</span>
          ))}
          {summary.lossy ? <span className="px-2 py-0.5 rounded-full border border-white/10 text-zinc-400">File nén sẵn: {summary.lossy}</span> : null}
        </div>
      )}
      {!batch.running && batch.failed > 0 && <div className="text-[10px] text-amber-300">{batch.failed} bài không giải mã được.</div>}
    </div>
  );
};

export const QualityCheckPanel: React.FC<{ track: Track }> = ({ track }) => {
  const cached = useSyncExternalStore(subscribe, () => QualityService.lookup(track));
  const [fresh, setFresh] = useState<QualityResult | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    void QualityService.init();
    return () => abort.current?.abort();
  }, []);

  if (!QualityService.canCheck(track)) return null;
  const result = fresh ?? cached;

  const start = async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setError(null);
    setProgress(0);
    try {
      setFresh(await QualityService.check(track, { spectrogram: true, signal: controller.signal, onProgress: setProgress }));
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Không kiểm tra được bài này.');
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setProgress(null);
      }
    }
  };

  const report = result?.kind === 'report' ? result : null;
  const m = report?.measured;

  return (
    <div className="p-4 rounded-2xl bg-zinc-900/30 border border-white/5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-bold text-zinc-200">
          <AudioWaveform size={14} className="text-indigo-400" /> Kiểm tra lossless thật hay giả
        </span>
        {progress === null ? (
          <button onClick={() => void start()} className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-500/30 hover:bg-indigo-500/30">
            <ScanSearch size={12} /> {result ? 'Kiểm tra lại' : 'Kiểm tra'}
          </button>
        ) : (
          <button onClick={() => abort.current?.abort()} className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] bg-zinc-800 text-zinc-200">
            Hủy
          </button>
        )}
      </div>
      {progress !== null && <LoadingStatus label="Đang phân tích chất lượng âm thanh…"
        progress={{ current: progress, total: 1 }} />}

      {progress === null && !result && !error && (
        <p className="text-[11px] text-zinc-400 leading-relaxed">
          Giải mã toàn bộ bài và phân tích phổ để xem file có thật là lossless như định dạng khai báo không: bản chuyển từ MP3/AAC,
          Hi-Res upsample hay 24-bit đệm số 0. Chạy hoàn toàn trên máy, không sửa tệp.
        </p>
      )}
      {error && <div className="text-[11px] text-red-300">{error}</div>}

      {result?.kind === 'lossy' && (
        <div className="text-[11px] text-zinc-300">
          Đây là file nén sẵn ({result.codec}{result.bitrate ? `, ${Math.round(result.bitrate / 1000)} kbps` : ''}), không có gì để kiểm tra lossless.
        </div>
      )}

      {report && m && (
        <>
          <div className={`rounded-xl border px-3 py-2 ${VERDICT_STYLES[report.verdict]}`}>
            <div className="text-sm font-bold">{VERDICT_LABELS[report.verdict]}
              <span className="ml-2 text-[10px] font-medium opacity-80">({CONFIDENCE_LABELS[report.confidence]})</span>
            </div>
            <div className="text-[11px] opacity-90 mt-0.5">{VERDICT_NOTES[report.verdict]}</div>
          </div>

          <div className="divide-y divide-white/5 rounded-xl border border-white/5">
            {report.evidence.map((e) => {
              const d = describeEvidence(e, m.declaredBits);
              const s = STATUS_MARK[e.status];
              return (
                <div key={e.id} className="grid grid-cols-[1rem_1fr_auto] gap-2 px-2.5 py-1.5 items-baseline">
                  <span className={`text-xs font-bold ${s.className}`} aria-label={s.label}>{s.mark}</span>
                  <div className="min-w-0">
                    <div className="text-[11px] text-zinc-200">{d.title}</div>
                    <div className="text-[10px] text-zinc-500">{d.note}</div>
                  </div>
                  <span className="text-[11px] font-mono text-zinc-300">{d.value}</span>
                </div>
              );
            })}
          </div>

          {m.spectrum.length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-zinc-500 mb-1">Phổ trung bình</div>
              <SpectrumChart points={m.spectrum} topHz={m.rate / 2} cutoffHz={m.cutoffHz} />
            </div>
          )}
          {m.spectrogram ? (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-zinc-500 mb-1">Phổ theo thời gian (đường trắng: điểm cắt)</div>
              <SpectrogramView map={m.spectrogram} cutoffTrack={m.cutoffTrack} />
            </div>
          ) : (
            <div className="text-[10px] text-zinc-500">Bấm "Kiểm tra lại" để xem phổ theo thời gian.</div>
          )}
          <p className="text-[10px] text-zinc-500 leading-relaxed">
            Đây là ước lượng từ phổ, không phải bằng chứng tuyệt đối: một encoder có bộ lọc bất thường vẫn có thể được đánh giá là thật.
            Định dạng: {report.codec}, {kHz(m.rate)}{m.declaredBits ? `, ${m.declaredBits}-bit` : ''}.
          </p>
        </>
      )}

      <BatchSection />
    </div>
  );
};
