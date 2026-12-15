import React, { useMemo, useSyncExternalStore } from 'react';
import { Volume2 } from 'lucide-react';
import { LOUDNESS_TARGETS, useAudioEffectsStore } from '../../stores/useAudioEffectsStore';
import { usePlayerStore, type LoudnessInfo } from '../../stores/usePlayerStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { LoudnessService } from '../../services/loudnessService';

const TARGET_LABELS: Record<number, string> = {
  [-14]: '-14 LUFS · Spotify/YouTube',
  [-16]: '-16 LUFS · Apple Music',
  [-18]: '-18 LUFS · ReplayGain',
};

const formatDb = (db: number) => `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;

function describe(info: LoudnessInfo): string {
  switch (info.state) {
    case 'off':
      return 'Đang tắt: mỗi bài phát ở mức gốc của nó.';
    case 'exclusive':
      return 'WASAPI Exclusive phát nguyên bản (bit-perfect), không cân bằng.';
    case 'provisional':
      return info.analyzing
        ? `Bài này đang được đo… tạm dùng ${formatDb(info.gainDb)}.`
        : `Chưa đo được bài này, tạm dùng ${formatDb(info.gainDb)}.`;
    case 'applied': {
      const from = info.source === 'tags' ? 'tag ReplayGain (bài)'
        : info.source === 'album-tags' ? 'tag ReplayGain (album)'
          : info.source === 'album-measured' ? `đo EBU R128 cả album ${info.lufs?.toFixed(1)} LUFS`
            : `đo EBU R128 ${info.lufs?.toFixed(1)} LUFS`;
      return `Bài này: ${formatDb(info.gainDb)} theo ${from}.`;
    }
  }
}

export const LoudnessCard: React.FC = () => {
  const enabled = useAudioEffectsStore((s) => s.isLoudnessNormalizationEnabled);
  const mode = useAudioEffectsStore((s) => s.loudnessMode);
  const target = useAudioEffectsStore((s) => s.loudnessTarget);
  const toggle = useAudioEffectsStore((s) => s.toggleLoudnessNormalization);
  const setMode = useAudioEffectsStore((s) => s.setLoudnessMode);
  const setTarget = useAudioEffectsStore((s) => s.setLoudnessTarget);
  const info = usePlayerStore((s) => s.loudnessInfo);
  const tracks = useLibraryStore((s) => s.tracks);
  const version = useSyncExternalStore(
    (listener) => LoudnessService.subscribe(listener),
    () => cacheVersion.current,
  );
  const local = useMemo(() => tracks.filter((track) => track.source === 'local'), [tracks]);
  const analyzed = useMemo(() => LoudnessService.analyzedCount(local), [local, version]);

  return (
    <div className={`p-3 rounded-xl border transition-all flex flex-col justify-between gap-2 ${
      enabled ? 'bg-rose-500/10 border-rose-500/30' : 'bg-zinc-900/60 border-white/5'
    }`}>
      <div>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <Volume2 size={15} className={enabled ? 'text-rose-400' : 'text-zinc-500'} />
            <span className="text-xs font-bold text-white">Chuẩn hóa âm lượng</span>
          </div>
          <button
            onClick={toggle}
            aria-pressed={enabled}
            className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border transition-all ${
              enabled ? 'bg-rose-500 text-white border-rose-400 font-bold' : 'bg-zinc-800 text-zinc-500 border-white/5'
            }`}
          >
            {enabled ? 'BẬT' : 'TẮT'}
          </button>
        </div>
        <p className="text-[10px] text-zinc-400 leading-tight">
          Đưa mọi bài về cùng độ lớn cảm nhận: dùng tag ReplayGain nếu file có, không thì tự đo theo EBU R128
          ngay trên máy. Không nén dải động; chỉ có limiter ở −1 dBFS chống méo.
        </p>
      </div>

      <div className={`flex flex-col gap-1.5 ${enabled ? '' : 'opacity-50 pointer-events-none'}`}>
        <div className="flex rounded-lg bg-zinc-950/60 p-0.5 border border-white/5" role="group" aria-label="Chế độ cân bằng">
          {(['track', 'album'] as const).map((value) => (
            <button
              key={value}
              onClick={() => setMode(value)}
              aria-pressed={mode === value}
              className={`flex-1 whitespace-nowrap text-[10px] font-bold py-1 rounded-md transition-colors ${
                mode === value ? 'bg-rose-500/80 text-white' : 'text-zinc-400 hover:text-white'
              }`}
              title={value === 'album' ? 'Giữ chênh lệch to nhỏ giữa các bài trong cùng album' : 'Mỗi bài về cùng một mức'}
            >
              {value === 'track' ? 'Theo bài' : 'Theo album'}
            </button>
          ))}
        </div>
        <select
          value={target}
          onChange={(e) => setTarget(Number(e.target.value))}
          aria-label="Mức mục tiêu"
          className="w-full text-[10px] font-mono bg-zinc-950/60 border border-white/5 rounded-lg px-1.5 py-1 text-zinc-200 cursor-pointer"
        >
          {LOUDNESS_TARGETS.map((value) => (
            <option key={value} value={value}>{TARGET_LABELS[value]}</option>
          ))}
        </select>
      </div>

      <div className="text-[9px] font-mono text-zinc-500 space-y-0.5">
        <div>{describe(info)}</div>
        {local.length > 0 && <div>Đã có độ lớn của {analyzed}/{local.length} bài trên máy (đo nền khi rảnh)</div>}
      </div>
    </div>
  );
};

// Bumped on every cache change so useSyncExternalStore re-renders the count.
const cacheVersion = { current: 0 };
LoudnessService.subscribe(() => { cacheVersion.current++; });
