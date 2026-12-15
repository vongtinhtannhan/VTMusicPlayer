import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Cable, CheckCircle2, Download, Loader2, X } from 'lucide-react';
import { audioEngine } from '../../services/audioEngine';
import { activeAudioOutput, useAudioOutputStore, useLiveAudioOutputs } from '../../stores/useAudioOutputStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useQueueStore } from '../../stores/useQueueStore';
import type { Track } from '../../types';
import { buildRouteStages, exclusiveSupportNotice, resampleNotice, subsonicStreamNote } from '../../utils/audioRoute';
import { usePrefsStore } from '../../stores/usePrefsStore';

const sources: Record<Track['source'], string> = {
  local: 'Tệp cục bộ',
  subsonic: 'Navidrome / Subsonic',
  radio: 'Radio trực tuyến',
  podcast: 'Podcast',
};
const connections = {
  usb: 'Âm thanh USB', bluetooth: 'Bluetooth', hdmi: 'HDMI', spdif: 'S/PDIF', internal: 'Âm thanh onboard (PCI)',
  unknown: 'Loại kết nối chưa xác định',
};
const button = 'rounded-lg bg-white/10 px-3 py-2 text-xs font-medium text-white hover:bg-white/20 disabled:opacity-40';
const primaryButton = 'inline-flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-40';

export function AudioRouteDetails({ track }: { track: Track | null }) {
  useLiveAudioOutputs();
  const snapshot = useAudioOutputStore((s) => s.snapshot);
  const status = useAudioOutputStore((s) => s.status);
  const playing = usePlayerStore((s) => s.isPlaying);
  const rate = usePlayerStore((s) => s.playbackRate);
  const output = activeAudioOutput(status, snapshot);
  const activeEndpoint = snapshot?.endpoints.find((device) => device.id === output?.id);
  const graph = audioEngine.getGraphInfo();
  const dspList = [
    graph.equalizer && 'EQ', graph.tube && 'giả lập ampli đèn',
    graph.spatial && 'âm thanh vòm', graph.normalization && 'cân bằng âm lượng',
    rate !== 1 && `tốc độ ${rate}×`,
  ].filter((item): item is string => Boolean(item));
  const dsp = dspList.join(' · ');
  const trackFormat = [track?.format, track?.bitsPerSample && `${track.bitsPerSample} bit`,
    track?.sampleRate && `${track.sampleRate / 1000} kHz`].filter(Boolean).join(' · ');
  const maxBitRate = usePrefsStore((s) => s.subsonicMaxBitRate);
  const stream = track?.source === 'subsonic' ? subsonicStreamNote(maxBitRate) : null;

  const resample = status.mode === 'shared' && playing && track?.source !== 'radio'
    ? resampleNotice(track?.sampleRate, graph.sampleRate, activeEndpoint?.mix?.sampleRate) : null;
  const resampled = Boolean(resample);
  // Exclusive is preferred but this device can't take the track's format: warn before it falls back.
  const wantsExclusive = useAudioOutputStore((s) => s.exclusiveEnabled);
  const chosenId = useAudioOutputStore((s) => s.endpointId) || snapshot?.defaultId;
  const chosenEndpoint = snapshot?.endpoints.find((device) => device.id === chosenId);
  const exclusiveSupport = wantsExclusive && status.mode !== 'exclusive' && track?.source === 'local'
    ? exclusiveSupportNotice(track.sampleRate, track.bitsPerSample, chosenEndpoint?.exclusive) : null;
  const stages = buildRouteStages({
    mode: status.mode,
    sourceLabel: track ? sources[track.source] : null,
    sourceSpec: trackFormat,
    transcoded: stream?.transcoded ?? false,
    lossySource: status.mode === 'exclusive' && status.details.lossy,
    dsp: dspList,
    graphRate: graph.sampleRate,
    mixRate: activeEndpoint?.mix?.sampleRate,
    resampled,
    exclusiveRate: status.mode === 'exclusive'
      ? `${status.details.output.sampleRate / 1000} kHz · ${status.details.output.format}` : undefined,
    deviceName: output?.name,
  });
  const stageTone = { ok: 'border-emerald-400/40 text-emerald-200', warn: 'border-amber-400/50 text-amber-200', neutral: 'border-white/15 text-zinc-200' };

  return <section className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4">
    <h4 className="text-sm font-semibold text-white">Đường tín hiệu</h4>
    <ol aria-label="Các chặng của đường tín hiệu" className="flex flex-wrap items-stretch gap-1.5 text-[11px]">
      {stages.map((stage, index) => <li key={stage.id} className="flex items-center gap-1.5">
        {index > 0 && <span aria-hidden className="text-zinc-600">→</span>}
        <div className={`rounded-lg border bg-black/20 px-2 py-1 ${stageTone[stage.tone]}`}>
          <p className="text-[10px] text-zinc-500">{stage.label}</p>
          <p className="max-w-[9.5rem] break-words font-medium">{stage.value}</p>
        </div>
      </li>)}
    </ol>
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      <dt className="text-zinc-400">Nguồn nhạc</dt>
      <dd className="break-words text-zinc-200">{track ? sources[track.source] : 'Chưa phát bài nào'}</dd>
      {trackFormat && <><dt className="text-zinc-400">{track?.source === 'local' ? 'Thông số tệp' : 'Thông số nguồn'}</dt>
        <dd>{trackFormat}{stream && ` · ${stream.text}`}</dd></>}
      <dt className="text-zinc-400">Chế độ</dt>
      <dd>{status.mode === 'exclusive'
        ? `WASAPI Exclusive · ${!status.details.verdict ? 'Chưa kiểm tra được Bit-perfect' : status.details.verdict.bitPerfect ? 'Bit-perfect (đã kiểm tra phía phần mềm)' : 'Không đạt Bit-perfect'}`
        : status.mode === 'opening' ? 'Đang mở WASAPI Exclusive…' : 'Chia sẻ · Web Audio'}</dd>
      <dt className="text-zinc-400">Thiết bị</dt>
      <dd className="break-words">{output
        ? `${output.name}${playing ? ' · Đang phát' : status.mode === 'exclusive' ? ' · Đã mở' : ''}`
        : 'Chưa xác định đầu ra của VT Player'}</dd>
      {status.mode === 'exclusive' ? <>
        <dt className="text-zinc-400">PCM giải mã</dt>
        <dd>{status.details.decoded.sampleRate / 1000} kHz · {status.details.decoded.channels} kênh · {status.details.decoded.format}</dd>
        <dt className="text-zinc-400">PCM gửi WASAPI</dt>
        <dd>{status.details.output.sampleRate / 1000} kHz · {status.details.output.channels} kênh · {status.details.output.format}</dd>
        {status.details.codec && <><dt className="text-zinc-400">Codec</dt>
          <dd>{status.details.codec}{status.details.lossy && ' · nén mất dữ liệu, Exclusive chỉ bỏ qua bộ trộn Windows'}</dd></>}
        <dt className="text-zinc-400">Xử lý</dt><dd>DSP của app được bỏ qua · tốc độ 1×</dd>
      </> : <>
        {graph.sampleRate && <><dt className="text-zinc-400">Web Audio</dt><dd>{graph.sampleRate / 1000} kHz{dsp && ` · ${dsp}`}</dd></>}
        {activeEndpoint?.mix && <><dt className="text-zinc-400">Bộ trộn Windows</dt>
          <dd>{activeEndpoint.mix.sampleRate / 1000} kHz · {activeEndpoint.mix.channels} kênh</dd></>}
      </>}
    </dl>
    {[resample, exclusiveSupport].filter(Boolean).map((notice) =>
      <p key={notice} role="status" className="border-t border-white/10 pt-3 text-xs leading-relaxed text-amber-300">{notice}</p>)}
    {status.mode === 'exclusive' && status.details.verdict && <div className="border-t border-white/10 pt-3">
      <p className={`mb-2 text-xs font-semibold ${status.details.verdict.bitPerfect ? 'text-emerald-300' : 'text-amber-300'}`}>
        {status.details.verdict.bitPerfect ? 'Tín hiệu đi tới WASAPI không bị app thay đổi' : 'Tín hiệu có thể bị thay đổi trước khi tới thiết bị'}
      </p>
      <ul className="space-y-1 text-xs">
        {status.details.verdict.checks.map((check) => <li key={check.id} className="flex gap-2">
          <span aria-hidden className={check.ok === true ? 'text-emerald-300' : check.ok === false ? 'text-amber-300' : 'text-zinc-500'}>
            {check.ok === true ? '✓' : check.ok === false ? '✗' : '?'}
          </span>
          <span className="text-zinc-300">{check.detail}</span>
        </li>)}
      </ul>
      <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
        Kiểm tra dựa trên thông số mpv báo cáo, chưa đo được dữ liệu tại DAC. Driver hoặc DAC vẫn có thể xử lý thêm.
      </p>
    </div>}
    {status.mode === 'fallback' && <p role="status" className="text-xs text-amber-300">{status.reason}</p>}
  </section>;
}

export function AudioOutputModal({ onClose }: { onClose: () => void }) {
  useLiveAudioOutputs();
  const snapshot = useAudioOutputStore((s) => s.snapshot);
  const status = useAudioOutputStore((s) => s.status);
  const enabled = useAudioOutputStore((s) => s.exclusiveEnabled);
  const endpointId = useAudioOutputStore((s) => s.endpointId);
  const setEnabled = useAudioOutputStore((s) => s.setExclusiveEnabled);
  const setEndpointId = useAudioOutputStore((s) => s.setEndpointId);
  const loading = usePlayerStore((s) => s.isLoading);
  const track = useQueueStore((s) => s.currentTrack);
  const [mpv, setMpv] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [mpvChecked, setMpvChecked] = useState(false);
  const [error, setError] = useState('');
  const api = window.electronAPI;
  const windows = api?.platform === 'win32';

  useEffect(() => {
    let mounted = true;
    void api?.getMpvExecutable?.().then((file) => { if (mounted) setMpv(file); }).catch(() => {})
      .finally(() => { if (mounted) setMpvChecked(true); });
    return () => { mounted = false; };
  }, [api]);

  async function findMpvAgain() {
    setPicking(true);
    setError('');
    try {
      const file = await api?.getMpvExecutable?.();
      setMpv(file ?? null);
      if (!file) setError('Vẫn chưa thấy mpv.exe. Hãy cài tự động hoặc chọn tệp thủ công.');
    } catch {
      setError('Không tìm được mpv.exe.');
    } finally { setPicking(false); }
  }

  async function installMpv() {
    setInstalling(true);
    setError('');
    try {
      const result = await api?.installMpv?.();
      if (result?.ok && result.path) setMpv(result.path);
      else setError(result?.error || 'Không cài được mpv.');
    } catch {
      setError('Không cài được mpv.');
    } finally { setInstalling(false); }
  }

  async function chooseMpv() {
    setPicking(true);
    setError('');
    try {
      const selected = await api?.chooseMpvExecutable?.();
      if (selected) setMpv(selected);
    } catch {
      setError('Hãy chọn đúng tệp mpv.exe đã cài trên máy.');
    } finally { setPicking(false); }
  }

  // Reopen the current track so the new output choice takes effect immediately.
  function applyNow() {
    const player = usePlayerStore.getState();
    if (track && !player.isLoading) void player.playTrack(track, player.isPlaying, player.currentTime);
  }

  const active = activeAudioOutput(status, snapshot);
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Thiết bị và đường tín hiệu" tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950 p-5 text-zinc-200 shadow-xl" onClick={(event) => event.stopPropagation()}>
        <header className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 font-bold text-white"><Cable size={19} className="text-indigo-300" /> Thiết bị và đường tín hiệu</h3>
          <button className={button} aria-label="Đóng" onClick={onClose}><X size={16} /></button>
        </header>
        <AudioRouteDetails track={track} />

        <h4 className="mb-2 mt-5 text-sm font-semibold text-white">Thiết bị đầu ra Windows</h4>
        {snapshot?.endpoints.length ? <ul className="divide-y divide-white/10 rounded-lg border border-white/10">
          {snapshot.endpoints.map((device) => <li key={device.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <div>
              <p>{device.name || 'Thiết bị âm thanh'}</p>
              <p className="text-xs text-zinc-400">{connections[device.connection]} · Đã kết nối</p>
              {device.exclusive && (device.exclusive.rates.length > 0) && <p className="text-xs text-zinc-500">
                Exclusive: {device.exclusive.bits.join('/')} bit · {device.exclusive.rates.map((hz) => hz / 1000).join(', ')} kHz
              </p>}
            </div>
            <div className="flex gap-2 text-xs">
              {snapshot.defaultId === device.id && <span className="text-zinc-400">Mặc định Windows</span>}
              {active?.id === device.id && <span className="text-emerald-300">VT Player</span>}
            </div>
          </li>)}
        </ul> : <p className="text-xs text-zinc-400">{windows ? 'Chưa đọc được danh sách thiết bị Windows.' : 'Danh sách thiết bị có trong ứng dụng Windows.'}</p>}

        {windows && <section className="mt-5 space-y-3 border-t border-white/10 pt-4">
          <h4 className="text-sm font-semibold text-white">WASAPI Exclusive · Thử nghiệm</h4>
          <p className="text-xs leading-relaxed text-zinc-400">
            Chế độ này gửi nhạc FLAC/WAV thẳng tới DAC, không qua bộ trộn âm của Windows. Để làm được việc đó, app dùng{' '}
            <a className="text-indigo-300 underline" href="https://mpv.io/" target="_blank" rel="noreferrer">mpv</a>
            , một trình phát mã nguồn mở miễn phí. Nghe nhạc bình thường không cần mpv.
          </p>
          <div className="rounded-lg border border-white/10 p-3">
            {mpv ? <p className="flex items-start gap-2 text-xs text-emerald-300"><CheckCircle2 size={15} className="mt-px shrink-0" />
              <span>Đã có mpv: <span className="break-all text-zinc-400">{mpv}</span></span></p>
              : <p className="flex items-start gap-2 text-xs text-amber-300"><AlertTriangle size={15} className="mt-px shrink-0" />
                <span>{!mpvChecked ? 'Đang tìm mpv.exe…' : installing ? 'Đang tải và cài mpv bản chính thức qua WinGet. Việc này có thể mất 1–2 phút…' : 'Chưa có mpv trên máy. Bấm "Cài mpv tự động" (cần mạng, không cần quyền quản trị).'}</span></p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {!mpv && <button className={primaryButton} disabled={installing || picking || !mpvChecked} onClick={() => { void installMpv(); }}>
                {installing ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} {installing ? 'Đang cài…' : 'Cài mpv tự động'}
              </button>}
              <button className={button} disabled={picking || installing || loading} onClick={() => { void chooseMpv(); }}>{mpv ? 'Đổi mpv.exe…' : 'Chọn mpv.exe…'}</button>
              {!mpv && <button className={button} disabled={picking || installing} onClick={() => { void findMpvAgain(); }}>Tìm lại</button>}
            </div>
            {!mpv && <p className="mt-2 text-xs text-zinc-500">
              Hoặc tải thủ công từ <a className="text-indigo-300 underline" href="https://mpv.io/installation/" target="_blank" rel="noreferrer">mpv.io/installation</a>,
              giải nén rồi bấm "Chọn mpv.exe…" và chọn tệp mpv.exe trong thư mục vừa giải nén.
            </p>}
          </div>
          {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={enabled} disabled={loading || (!mpv && !enabled)} onChange={(event) => { setEnabled(event.target.checked); applyNow(); }} />
            Ưu tiên WASAPI Exclusive
          </label>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            Thiết bị Exclusive
            <select className="max-w-full rounded-md border border-white/10 bg-zinc-900 p-2 text-xs" value={endpointId} disabled={loading} onChange={(event) => { setEndpointId(event.target.value); if (enabled) applyNow(); }}>
              <option value="">Mặc định Windows lúc mở bài</option>
              {endpointId && !snapshot?.endpoints.some((device) => device.id === endpointId) && <option value={endpointId}>Thiết bị đã chọn đang ngắt kết nối</option>}
              {snapshot?.endpoints.map((device) => <option key={device.id} value={device.id}>{device.name || 'Thiết bị âm thanh'}</option>)}
            </select>
          </label>
          <p className="text-xs leading-relaxed text-zinc-400">Thay đổi được áp dụng ngay cho bài đang phát (bài sẽ mở lại tại vị trí hiện tại). Khi phát Exclusive, hãy giảm âm lượng trên DAC hoặc ampli trước khi nghe. Thanh âm lượng của app dành cho chế độ chia sẻ.</p>
        </section>}
      </div>
    </div>, document.body,
  );
}
