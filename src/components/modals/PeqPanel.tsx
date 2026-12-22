import { askText } from '../../stores/usePromptStore';
import React, { useMemo, useRef, useState } from 'react';
import { beginLoading } from '../../stores/useLoadingTasks';
import { Download, Headphones, Plus, Power, Save, Search, Trash2, Upload, Wand2, X } from 'lucide-react';
import { usePeqStore, autoEqPresetName, type ImportOutcome } from '../../stores/usePeqStore';
import {
  PEQ_FILTER_TYPES, PEQ_LIMITS, eqResponseDb, hasGain, logFrequencies, peakGainDb, type PeqFilterType,
} from '../../services/peq/biquad';
import type { AutoEqEntry } from '../../services/peq/autoeq';

const TYPE_LABELS: Record<PeqFilterType, string> = {
  peak: 'Peak',
  lowshelf: 'Low shelf',
  highshelf: 'High shelf',
  lowpass: 'Low-pass',
  highpass: 'High-pass',
  bandpass: 'Band-pass',
  notch: 'Notch',
};

type Notice = { kind: 'info' | 'warn' | 'error'; lines: string[] };

const CURVE_FREQS = logFrequencies(20, 20000, 240);
const CURVE_W = 600;
const CURVE_H = 140;
const xOf = (freq: number) => (Math.log(freq / 20) / Math.log(1000)) * CURVE_W;

const ResponseCurve: React.FC<{ response: number[]; dim: boolean }> = ({ response, dim }) => {
  const span = Math.max(12, Math.ceil(Math.max(...response.map(Math.abs)) / 6) * 6);
  const yOf = (db: number) => CURVE_H / 2 - (db / span) * (CURVE_H / 2 - 6);
  const path = response.map((db, i) => `${i === 0 ? 'M' : 'L'}${xOf(CURVE_FREQS[i]).toFixed(1)},${yOf(db).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${CURVE_W} ${CURVE_H}`} className="w-full h-32" role="img" aria-label="Đáp tuyến tần số của EQ tham số">
      {[100, 1000, 10000].map((freq) => (
        <g key={freq}>
          <line x1={xOf(freq)} x2={xOf(freq)} y1={0} y2={CURVE_H} stroke="rgba(255,255,255,0.06)" />
          <text x={xOf(freq) + 3} y={CURVE_H - 4} fontSize="9" fill="rgba(255,255,255,0.35)">
            {freq >= 1000 ? `${freq / 1000}k` : freq}
          </text>
        </g>
      ))}
      {[-span / 2, span / 2].map((db) => (
        <line key={db} x1={0} x2={CURVE_W} y1={yOf(db)} y2={yOf(db)} stroke="rgba(255,255,255,0.05)" />
      ))}
      <line x1={0} x2={CURVE_W} y1={yOf(0)} y2={yOf(0)} stroke="rgba(255,255,255,0.2)" strokeDasharray="4 4" />
      <text x={4} y={10} fontSize="9" fill="rgba(255,255,255,0.35)">+{span} dB</text>
      <text x={4} y={CURVE_H - 14} fontSize="9" fill="rgba(255,255,255,0.35)">−{span} dB</text>
      <path d={path} fill="none" stroke={dim ? 'rgba(161,161,170,0.6)' : 'rgb(251,113,133)'} strokeWidth="2" />
    </svg>
  );
};

const NumberField: React.FC<{
  value: number;
  step: number;
  min: number;
  max: number;
  disabled?: boolean;
  label: string;
  onCommit: (value: number) => void;
}> = ({ value, step, min, max, disabled, label, onCommit }) => (
  <input
    type="number"
    aria-label={label}
    value={Number(value.toFixed(2))}
    step={step}
    min={min}
    max={max}
    disabled={disabled}
    onChange={(e) => {
      const next = Number.parseFloat(e.target.value);
      if (Number.isFinite(next)) onCommit(next);
    }}
    className="w-full min-w-0 bg-zinc-950/70 border border-white/5 rounded-md px-1.5 py-1 text-[11px] font-mono text-zinc-100 disabled:opacity-30"
  />
);

export const PeqPanel: React.FC = () => {
  const enabled = usePeqStore((s) => s.enabled);
  const preamp = usePeqStore((s) => s.preamp);
  const bands = usePeqStore((s) => s.bands);
  const presetName = usePeqStore((s) => s.presetName);
  const presets = usePeqStore((s) => s.presets);
  const store = usePeqStore.getState;

  const [notice, setNotice] = useState<Notice | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AutoEqEntry[] | null>(null);
  const [busy, setBusy] = useState<'search' | 'apply' | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const response = useMemo(() => eqResponseDb(bands, preamp, CURVE_FREQS), [bands, preamp]);
  const maxBoost = useMemo(() => peakGainDb(bands, preamp), [bands, preamp]);
  const presetNames = useMemo(() => Object.keys(presets).sort((a, b) => a.localeCompare(b)), [presets]);

  const reportImport = (outcome: ImportOutcome) => {
    if (outcome.status === 'imported') {
      setNotice({
        kind: outcome.warnings.length ? 'warn' : 'info',
        lines: [`Đã áp dụng "${outcome.name}".`, ...outcome.warnings],
      });
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 256 * 1024) {
      setNotice({ kind: 'error', lines: ['Tệp quá lớn để là một EQ tham số.'] });
      return;
    }
    try {
      const text = await file.text();
      let outcome = store().importApoText(text, file.name);
      if (outcome.status === 'exists') {
        if (!window.confirm(`Đã có preset "${outcome.name}". Thay thế?`)) return;
        outcome = store().importApoText(text, file.name, true);
      }
      reportImport(outcome);
    } catch (error) {
      setNotice({ kind: 'error', lines: [error instanceof Error ? error.message : 'Không đọc được tệp.'] });
    }
  };

  const onExport = () => {
    const blob = new Blob([store().exportApoText()], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(presetName || 'VT Music Player').replace(/[\\/:*?"<>|]/g, '_')} ParametricEQ.txt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const onSearch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    const done = beginLoading('Đang tìm cấu hình AutoEQ…');
    setBusy('search');
    try {
      setResults(await store().searchAutoEq(query));
      setNotice(null);
    } catch (error) {
      setResults(null);
      setNotice({ kind: 'error', lines: [error instanceof Error ? error.message : 'Tìm kiếm thất bại.'] });
    } finally {
      setBusy(null);
      done();
    }
  };

  const onPick = async (entry: AutoEqEntry) => {
    const done = beginLoading('Đang tải cấu hình AutoEQ…');
    setBusy('apply');
    try {
      let outcome = await store().applyAutoEq(entry);
      if (outcome.status === 'exists') {
        if (!window.confirm(`Đã có preset "${outcome.name}". Tải lại và thay thế?`)) return;
        outcome = await store().applyAutoEq(entry, true);
      }
      reportImport(outcome);
      setResults(null);
    } catch (error) {
      setNotice({ kind: 'error', lines: [`Không tải được EQ cho ${entry.name}: ${error instanceof Error ? error.message : error}`] });
    } finally {
      setBusy(null);
      done();
    }
  };

  const onSave = async () => {
    const name = await askText({ title: 'Tên preset', initial: presetName ?? '', confirmLabel: 'Lưu' });
    if (!name) return;
    if (store().presets[name] && name !== store().presetName && !window.confirm(`Đã có preset "${name}". Ghi đè?`)) return;
    store().savePreset(name);
  };

  const button = 'flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-zinc-900 border border-white/5 text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors disabled:opacity-40';

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => store().toggleEnabled()}
          aria-pressed={enabled}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${
            enabled ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' : 'bg-zinc-800 text-zinc-500 border border-white/5'
          }`}
        >
          <Power size={13} />
          {enabled ? 'PEQ BẬT' : 'PEQ TẮT'}
        </button>
        <select
          aria-label="Preset EQ tham số"
          value={presetName && presets[presetName] ? presetName : ''}
          onChange={(e) => e.target.value && store().loadPreset(e.target.value)}
          className="flex-1 min-w-[10rem] bg-zinc-900 border border-white/5 rounded-lg px-2 py-1.5 text-[11px] text-zinc-200"
        >
          <option value="">{presetName ? presetName : bands.length ? 'Tùy chỉnh (chưa lưu)' : 'Chọn preset…'}</option>
          {presetNames.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <button className={button} onClick={onSave} title="Lưu thành preset"><Save size={12} />Lưu</button>
        {presetName && presets[presetName] && (
          <button
            className={button}
            onClick={() => window.confirm(`Xóa preset "${presetName}"?`) && store().deletePreset(presetName)}
            title="Xóa preset này"
          >
            <Trash2 size={12} />
          </button>
        )}
        <button className={button} onClick={() => fileInput.current?.click()} title="Nhập ParametricEQ.txt của Equalizer APO / AutoEQ">
          <Upload size={12} />Nhập…
        </button>
        <button className={button} onClick={onExport} disabled={bands.length === 0} title="Xuất cho Equalizer APO">
          <Download size={12} />Xuất…
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".txt,text/plain"
          className="hidden"
          onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }}
        />
      </div>

      {/* AutoEQ */}
      <form onSubmit={onSearch} className="flex items-center gap-2">
        <div className="flex-1 flex items-center gap-2 bg-zinc-900 border border-white/5 rounded-lg px-2.5">
          <Headphones size={13} className="text-zinc-500 shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm tai nghe trong AutoEQ (vd: HD 600, Moondrop Aria)…"
            aria-label="Tên tai nghe"
            className="flex-1 bg-transparent py-1.5 text-[11px] text-zinc-100 placeholder:text-zinc-500 outline-none"
          />
          {results && (
            <button type="button" onClick={() => setResults(null)} aria-label="Đóng kết quả" className="text-zinc-500 hover:text-white">
              <X size={12} />
            </button>
          )}
        </div>
        <button type="submit" className={button} disabled={busy !== null || !query.trim()}>
          <Search size={12} />{busy === 'search' ? 'Đang tìm…' : 'Tìm'}
        </button>
      </form>
      {results && (
        <div className="max-h-44 overflow-y-auto rounded-lg border border-white/5 bg-zinc-900/60 divide-y divide-white/5">
          {results.length === 0 && <div className="p-2.5 text-[11px] text-zinc-500">Không tìm thấy tai nghe nào khớp.</div>}
          {results.map((entry) => (
            <button
              key={`${entry.source}/${entry.path}`}
              onClick={() => void onPick(entry)}
              disabled={busy !== null}
              className="w-full text-left px-2.5 py-1.5 hover:bg-white/5 disabled:opacity-50 flex items-baseline justify-between gap-2"
              title={`Áp dụng ${autoEqPresetName(entry)}`}
            >
              <span className="text-[11px] text-zinc-100 truncate">{entry.name}</span>
              <span className="text-[10px] text-zinc-500 shrink-0">{entry.source}{entry.rig ? ` · ${entry.rig}` : ''}</span>
            </button>
          ))}
        </div>
      )}
      <p className="text-[10px] text-zinc-500 leading-tight">
        Dữ liệu từ dự án AutoEQ (jaakkopasanen/AutoEq). Lần tìm đầu tải danh sách ~0.9 MB từ GitHub, giữ 1 tuần
        (dùng bản cũ khi mất mạng); tìm kiếm chạy ngay trên máy, chỉ tải EQ bạn chọn.
      </p>

      {notice && (
        <div className={`rounded-lg border px-2.5 py-2 text-[11px] space-y-0.5 ${
          notice.kind === 'error' ? 'border-red-500/30 bg-red-500/10 text-red-200'
            : notice.kind === 'warn' ? 'border-amber-500/30 bg-amber-500/10 text-amber-100'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
        }`} role="status">
          {notice.lines.map((line, i) => <div key={i}>{line}</div>)}
        </div>
      )}

      {/* Response */}
      <div className="rounded-2xl bg-zinc-900/50 border border-white/5 p-3">
        <ResponseCurve response={response} dim={!enabled} />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-[11px] text-zinc-300 flex-1 min-w-[14rem]">
            <span className="font-semibold">Preamp</span>
            <input
              type="range"
              min={PEQ_LIMITS.preamp[0]}
              max={PEQ_LIMITS.preamp[1]}
              step={0.1}
              value={preamp}
              onChange={(e) => store().setPreamp(Number.parseFloat(e.target.value))}
              className="flex-1 h-1 accent-rose-500 cursor-pointer"
              aria-label="Preamp (dB)"
            />
            <span className="font-mono w-14 text-right">{preamp > 0 ? '+' : ''}{preamp.toFixed(1)} dB</span>
          </label>
          {maxBoost > 0.05 && (
            <div className="flex items-center gap-2 text-[10px] text-amber-300">
              <span>EQ đẩy tới +{maxBoost.toFixed(1)} dB, có thể méo.</span>
              <button className={button} onClick={() => store().autoPreamp()}><Wand2 size={12} />Tự chỉnh preamp</button>
            </div>
          )}
        </div>
      </div>

      {/* Bands */}
      <div className="rounded-2xl bg-zinc-900/40 border border-white/5 p-2.5">
        {bands.length > 0 && (
          <div className="grid grid-cols-[1.5rem_6.5rem_1fr_1fr_1fr_1.75rem] gap-1.5 px-0.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            <span />
            <span>Loại</span>
            <span>Tần số (Hz)</span>
            <span>Gain (dB)</span>
            <span>Q</span>
            <span />
          </div>
        )}
        <div className="space-y-1 max-h-56 overflow-y-auto">
          {bands.map((band, index) => (
            <div key={index} className={`grid grid-cols-[1.5rem_6.5rem_1fr_1fr_1fr_1.75rem] gap-1.5 items-center ${band.enabled ? '' : 'opacity-50'}`}>
              <input
                type="checkbox"
                checked={band.enabled}
                onChange={(e) => store().updateBand(index, { enabled: e.target.checked })}
                aria-label={`Bật dải ${index + 1}`}
                className="accent-rose-500 justify-self-center"
              />
              <select
                value={band.type}
                onChange={(e) => store().updateBand(index, { type: e.target.value as PeqFilterType })}
                aria-label={`Loại bộ lọc dải ${index + 1}`}
                className="bg-zinc-950/70 border border-white/5 rounded-md px-1 py-1 text-[11px] text-zinc-100"
              >
                {PEQ_FILTER_TYPES.map((type) => <option key={type} value={type}>{TYPE_LABELS[type]}</option>)}
              </select>
              <NumberField label={`Tần số dải ${index + 1}`} value={band.freq} step={1} min={PEQ_LIMITS.freq[0]} max={PEQ_LIMITS.freq[1]}
                onCommit={(freq) => store().updateBand(index, { freq })} />
              <NumberField label={`Gain dải ${index + 1}`} value={band.gain} step={0.1} min={PEQ_LIMITS.gain[0]} max={PEQ_LIMITS.gain[1]}
                disabled={!hasGain(band.type)} onCommit={(gain) => store().updateBand(index, { gain })} />
              <NumberField label={`Q dải ${index + 1}`} value={band.q} step={0.01} min={PEQ_LIMITS.q[0]} max={PEQ_LIMITS.q[1]}
                onCommit={(q) => store().updateBand(index, { q })} />
              <button
                onClick={() => store().removeBand(index)}
                aria-label={`Xóa dải ${index + 1}`}
                className="p-1 rounded-md text-zinc-500 hover:text-red-300 hover:bg-white/5 justify-self-center"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between pt-2">
          <span className="text-[10px] text-zinc-500">
            {bands.length === 0 ? 'Chưa có dải nào: thêm dải, nhập file hoặc tìm tai nghe ở trên.' : `${bands.length}/${PEQ_LIMITS.maxBands} dải`}
          </span>
          <div className="flex gap-1.5">
            {bands.length > 0 && <button className={button} onClick={() => store().clearBands()}>Xóa hết</button>}
            <button className={button} onClick={() => store().addBand()} disabled={bands.length >= PEQ_LIMITS.maxBands}>
              <Plus size={12} />Thêm dải
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
