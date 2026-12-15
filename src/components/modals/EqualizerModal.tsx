import React, { memo, useEffect, useRef, useState } from 'react';
import { X, Sliders, RotateCcw, Power, Flame, Compass, Blend, Gauge } from 'lucide-react';
import { useEqualizerStore, EQ_PRESETS } from '../../stores/useEqualizerStore';
import { useAudioEffectsStore } from '../../stores/useAudioEffectsStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { LoudnessCard } from './LoudnessCard';
import { PeqPanel } from './PeqPanel';
import { usePeqStore } from '../../stores/usePeqStore';

interface EqualizerModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const BAND_DESCRIPTIONS: Record<number, string> = {
  32: 'Sub-Bass',
  64: 'Bass',
  125: 'Low Bass',
  250: 'Warmth',
  500: 'Low Mid',
  1000: 'Mid',
  2000: 'High Mid',
  4000: 'Presence',
  8000: 'Treble',
  16000: 'Air',
};

const clampGain = (gain: number) => Math.max(-12, Math.min(12, Math.round(gain)));

/** One band. Memoised: dragging a band re-renders only that band, not the other nine. */
const VerticalEqSlider = memo(function VerticalEqSlider({ index, frequency, gain, disabled, onChange }: {
  index: number;
  frequency: number;
  gain: number;
  disabled: boolean;
  onChange: (index: number, gain: number) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const gainRef = useRef(gain);
  gainRef.current = gain;

  const formatFreq = (freq: number) => {
    return freq >= 1000 ? `${freq / 1000}k` : `${freq}`;
  };

  // A pointer move that stays on the same dB step must not write to the store again.
  const setGain = (next: number) => {
    const value = clampGain(next);
    if (value === gainRef.current) return;
    gainRef.current = value;
    onChange(index, value);
  };
  const setGainRef = useRef(setGain);
  setGainRef.current = setGain;

  const calculateGain = (clientY: number) => {
    if (!trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    setGain(12 - ratio * 24); // top: +12dB, bottom: -12dB
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    calculateGain(e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || disabled) return;
    calculateGain(e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    setIsDragging(false);
  };

  // React registers wheel listeners as passive, so preventDefault() there is ignored and the dialog
  // scrolls while the band changes. A native non-passive listener keeps the wheel on the slider.
  useEffect(() => {
    const el = rootRef.current;
    if (!el || disabled) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setGainRef.current(gainRef.current + (e.deltaY < 0 ? 1 : -1));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [disabled]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const step: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 3, PageDown: -3 };
    let next: number | null = null;
    if (e.key in step) next = gainRef.current + step[e.key];
    if (e.key === 'Home') next = 12;
    if (e.key === 'End') next = -12;
    if (e.key === '0' || e.key === 'Delete') next = 0;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation(); // arrows must not also seek or change volume
    setGain(next);
  };

  // 0% at +12dB, 50% at 0dB, 100% at -12dB
  const thumbPercent = ((12 - gain) / 24) * 100;
  const isPositive = gain > 0;
  const isNegative = gain < 0;
  const fillTop = isPositive ? thumbPercent : 50;
  const fillHeight = isPositive ? 50 - thumbPercent : thumbPercent - 50;

  return (
    <div
      ref={rootRef}
      className={`flex-1 min-w-0 flex flex-col items-center h-full justify-between select-none transition-opacity ${
        disabled ? 'opacity-40 cursor-not-allowed' : ''
      }`}
      title={`${formatFreq(frequency)}Hz: ${gain > 0 ? `+${gain}` : gain}dB\n(Kéo hoặc cuộn chuột, nhấp đúp để đặt lại 0dB)`}
    >
      {/* Gain dB Indicator */}
      <div
        className={`font-mono text-[11px] font-bold px-1.5 py-0.5 rounded transition-all ${
          gain > 0
            ? 'text-rose-400 bg-rose-500/10'
            : gain < 0
              ? 'text-indigo-400 bg-indigo-500/10'
              : 'text-zinc-500 bg-transparent'
        }`}
      >
        {gain > 0 ? `+${gain}` : gain}
        <span className="text-[9px] font-normal ml-0.5 opacity-70">dB</span>
      </div>

      {/* Interactive Track Area */}
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={() => { if (!disabled) setGain(0); }}
        onKeyDown={handleKeyDown}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${formatFreq(frequency)} Hz`}
        aria-orientation="vertical"
        aria-valuemin={-12}
        aria-valuemax={12}
        aria-valuenow={gain}
        aria-valuetext={`${gain > 0 ? `+${gain}` : gain} dB`}
        aria-disabled={disabled}
        className="relative w-8 h-44 rounded-lg flex items-center justify-center cursor-pointer touch-none group py-1"
      >
        {/* Background slot track */}
        <div className="w-1.5 h-full bg-zinc-800/90 rounded-full relative overflow-hidden shadow-inner">
          {/* Zero dB Center Mark */}
          <div className="absolute top-1/2 left-0 right-0 -translate-y-1/2 h-[1px] bg-white/20" />

          {/* Active Fill Level Bar */}
          {(isPositive || isNegative) && (
            <div
              className={`absolute left-0 right-0 rounded-full transition-all duration-75 ${
                isPositive
                  ? 'bg-gradient-to-t from-indigo-500 to-rose-500'
                  : 'bg-gradient-to-b from-indigo-500 to-zinc-600'
              }`}
              style={{
                top: `${fillTop}%`,
                height: `${fillHeight}%`,
              }}
            />
          )}
        </div>

        {/* 0dB Reference Tick Marks on Track Sides */}
        <div className="absolute top-1/2 left-0.5 w-1.5 h-[1px] bg-white/30 pointer-events-none" />
        <div className="absolute top-1/2 right-0.5 w-1.5 h-[1px] bg-white/30 pointer-events-none" />

        {/* Tactile Draggable Thumb */}
        <div
          className={`absolute left-1/2 -translate-x-1/2 w-6 h-3 rounded-full border border-white/20 shadow-lg flex items-center justify-center transition-transform pointer-events-none ${
            isDragging
              ? 'scale-125 bg-rose-500 shadow-rose-500/50 border-white ring-2 ring-rose-400/40'
              : 'bg-zinc-200 group-hover:bg-white group-hover:scale-110 shadow-black/60'
          }`}
          style={{
            top: `calc(${thumbPercent}% - 6px)`,
          }}
        >
          <div className="w-2.5 h-[1px] bg-zinc-700/60 rounded" />
        </div>
      </div>

      {/* Frequency Label & Acoustic Band Name */}
      <div className="flex flex-col items-center mt-1 text-center w-full">
        <span className="font-semibold text-xs text-zinc-200">
          {formatFreq(frequency)}
          <span className="text-[10px] text-zinc-500 font-normal ml-0.5">Hz</span>
        </span>
        <span className="text-[9px] text-zinc-500 truncate w-full max-w-[48px] uppercase tracking-tighter">
          {BAND_DESCRIPTIONS[frequency] || ''}
        </span>
      </div>
    </div>
  );
});

export const EqualizerModal: React.FC<EqualizerModalProps> = ({ isOpen, onClose }) => {
  const isEnabled = useEqualizerStore((s) => s.isEnabled);
  const toggleEnabled = useEqualizerStore((s) => s.toggleEnabled);
  const activePresetName = useEqualizerStore((s) => s.activePresetName);
  const gains = useEqualizerStore((s) => s.gains);
  const frequencies = useEqualizerStore((s) => s.frequencies);
  const setBandGain = useEqualizerStore((s) => s.setBandGain);
  const selectPreset = useEqualizerStore((s) => s.selectPreset);
  const resetEqualizer = useEqualizerStore((s) => s.resetEqualizer);
  const initEqualizer = useEqualizerStore((s) => s.initEqualizer);
  const peqEnabled = usePeqStore((s) => s.enabled);
  const [eqTab, setEqTab] = useState<'graphic' | 'parametric' | 'effects'>(() => (usePeqStore.getState().enabled ? 'parametric' : 'graphic'));

  // Audiophile Effects
  const isTubeWarmthEnabled = useAudioEffectsStore((s) => s.isTubeWarmthEnabled);
  const tubeDrive = useAudioEffectsStore((s) => s.tubeDrive);
  const toggleTubeWarmth = useAudioEffectsStore((s) => s.toggleTubeWarmth);
  const setTubeDrive = useAudioEffectsStore((s) => s.setTubeDrive);

  const isSpatialAudioEnabled = useAudioEffectsStore((s) => s.isSpatialAudioEnabled);
  const spatialWidth = useAudioEffectsStore((s) => s.spatialWidth);
  const toggleSpatialAudio = useAudioEffectsStore((s) => s.toggleSpatialAudio);
  const setSpatialWidth = useAudioEffectsStore((s) => s.setSpatialWidth);


  const crossfadeSeconds = usePlayerStore((s) => s.crossfadeSeconds);
  const setCrossfadeSeconds = usePlayerStore((s) => s.setCrossfadeSeconds);
  const playbackRate = usePlayerStore((s) => s.playbackRate);
  const setPlaybackRate = usePlayerStore((s) => s.setPlaybackRate);
  const preservesPitch = usePlayerStore((s) => s.preservesPitch);
  const setPreservesPitch = usePlayerStore((s) => s.setPreservesPitch);

  useEffect(() => {
    initEqualizer();
  }, [initEqualizer]);

  if (!isOpen) return null;

  return (
    <div role="dialog" aria-modal="true" aria-label="Bộ cân bằng âm thanh" tabIndex={-1} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-in fade-in duration-200 select-none">
      <div className="w-full max-w-3xl bg-zinc-950 border border-white/10 rounded-3xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-gradient-to-tr from-rose-500 to-indigo-500 text-white shadow-lg shadow-rose-500/20">
              <Sliders size={18} />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">Bộ cân bằng âm thanh</h3>
              <p className="text-xs text-zinc-400">EQ, hiệu ứng và cách phát nhạc</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Toggle EQ On/Off (graphic EQ; the PEQ tab has its own switch) */}
            {eqTab === 'graphic' && <button
              onClick={toggleEnabled}
              aria-pressed={isEnabled}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${
                isEnabled
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30 shadow-sm shadow-rose-500/20'
                  : 'bg-zinc-800 text-zinc-500 border border-white/5'
              }`}
            >
              <Power size={13} />
              <span>{isEnabled ? 'EQ BẬT' : 'EQ TẮT'}</span>
            </button>}

            <button
              onClick={onClose}
              aria-label="Đóng"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Tabs. The dot shows which stage is switched on. */}
        <div className="mx-6 mb-3 flex shrink-0 gap-1 p-1 rounded-xl bg-zinc-900/60 border border-white/5 self-start max-w-full overflow-x-auto" role="tablist" aria-label="Nhóm cài đặt âm thanh">
          {([
            ['graphic', 'EQ 10 dải', isEnabled],
            ['parametric', 'PEQ · AutoEQ', peqEnabled],
            ['effects', 'Hiệu ứng & phát', isTubeWarmthEnabled || isSpatialAudioEnabled || crossfadeSeconds > 0],
          ] as const).map(([tab, label, on]) => (
            <button
              key={tab}
              role="tab"
              aria-selected={eqTab === tab}
              onClick={() => setEqTab(tab)}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                eqTab === tab ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-rose-400' : 'bg-zinc-600'}`} aria-hidden />
              {label}
            </button>
          ))}
        </div>

        {/* Only this part scrolls; header, tabs and footer stay put. */}
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-white/5 px-6 py-4">
        {eqTab === 'parametric' && <PeqPanel />}

        {eqTab === 'graphic' && (
          <>
        {/* Preset Selector */}
        <div className="mb-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Mẫu âm thanh sẵn có">
            {EQ_PRESETS.map((preset) => {
              const isSelected = activePresetName === preset.name;
              return (
                <button
                  key={preset.name}
                  onClick={() => selectPreset(preset.name)}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all ${
                    isSelected
                      ? 'bg-gradient-to-r from-rose-500 to-indigo-500 text-white font-semibold shadow-md shadow-rose-500/20'
                      : 'bg-zinc-900 text-zinc-400 hover:text-white hover:bg-zinc-800 border border-white/5'
                  }`}
                >
                  {preset.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* 10 Vertical Sliders Card */}
        <div className="p-4 rounded-2xl bg-zinc-900/50 border border-white/5 flex items-stretch justify-between gap-1 sm:gap-2 h-72 relative">

          {/* Render 10 sliders */}
          {frequencies.map((freq, idx) => {
            const gain = gains[idx] || 0;
            return (
              <VerticalEqSlider
                key={freq}
                index={idx}
                frequency={freq}
                gain={gain}
                disabled={!isEnabled}
                onChange={setBandGain}
              />
            );
          })}
        </div>
        <p className="mt-2 text-center text-[11px] text-zinc-500">
          Kéo, cuộn chuột hoặc dùng phím mũi tên để chỉnh; nhấp đúp để đưa về 0 dB
        </p>
          </>
        )}

        {eqTab === 'effects' && (
          <>
        {/* DSP: tube warmth, stereo widening, volume levelling */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {/* 1. Tube Amp Warmth */}
            <div className={`p-3 rounded-xl border transition-all ${
              isTubeWarmthEnabled
                ? 'bg-amber-500/10 border-amber-500/30'
                : 'bg-zinc-900/60 border-white/5'
            }`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <Flame size={15} className={isTubeWarmthEnabled ? 'text-amber-400' : 'text-zinc-500'} />
                  <span className="text-xs font-bold text-white">Ampli Đèn (Tube Amp)</span>
                </div>
                <button
                  onClick={toggleTubeWarmth}
                  className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border transition-all ${
                    isTubeWarmthEnabled
                      ? 'bg-amber-500 text-zinc-950 border-amber-400 font-bold'
                      : 'bg-zinc-800 text-zinc-500 border-white/5'
                  }`}
                >
                  {isTubeWarmthEnabled ? 'BẬT' : 'TẮT'}
                </button>
              </div>
              <p className="text-[10px] text-zinc-400 mb-2 leading-tight">
                Tạo hài âm ấm áp analog và làm mềm dải trầm giống ampli đèn cao cấp.
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={10}
                  max={90}
                  step={5}
                  value={tubeDrive}
                  disabled={!isTubeWarmthEnabled}
                  onChange={(e) => setTubeDrive(Number.parseInt(e.target.value, 10))}
                  className="flex-1 h-1 accent-amber-500 bg-white/10 rounded-full cursor-pointer disabled:opacity-30"
                />
                <span className="text-[10px] font-mono text-zinc-400 w-7 text-right font-bold">
                  {tubeDrive}%
                </span>
              </div>
            </div>

            {/* 2. 3D Spatial Audio Widener */}
            <div className={`p-3 rounded-xl border transition-all ${
              isSpatialAudioEnabled
                ? 'bg-indigo-500/10 border-indigo-500/30'
                : 'bg-zinc-900/60 border-white/5'
            }`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <Compass size={15} className={isSpatialAudioEnabled ? 'text-indigo-400' : 'text-zinc-500'} />
                  <span className="text-xs font-bold text-white">Âm thanh vòm 3D</span>
                </div>
                <button
                  onClick={toggleSpatialAudio}
                  className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border transition-all ${
                    isSpatialAudioEnabled
                      ? 'bg-indigo-500 text-white border-indigo-400 font-bold'
                      : 'bg-zinc-800 text-zinc-500 border-white/5'
                  }`}
                >
                  {isSpatialAudioEnabled ? 'BẬT' : 'TẮT'}
                </button>
              </div>
              <p className="text-[10px] text-zinc-400 mb-2 leading-tight">
                Mở rộng không gian trường âm stereo cho tai nghe, tạo chiều sâu 3D.
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={spatialWidth}
                  disabled={!isSpatialAudioEnabled}
                  onChange={(e) => setSpatialWidth(Number.parseInt(e.target.value, 10))}
                  className="flex-1 h-1 accent-indigo-500 bg-white/10 rounded-full cursor-pointer disabled:opacity-30"
                />
                <span className="text-[10px] font-mono text-zinc-400 w-7 text-right font-bold">
                  {spatialWidth}%
                </span>
              </div>
            </div>

            {/* 3. Volume levelling (ReplayGain / EBU R128) */}
            <LoudnessCard />
          </div>

        {/* Playback Experience: Fade transition & Speed/Pitch */}
        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {/* Fade transition */}
          <div className="p-3 rounded-xl bg-zinc-900/60 border border-white/5 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5">
                <Blend size={14} className="text-rose-400" />
                <span className="text-xs font-bold text-white">Crossfade khi chuyển bài</span>
              </div>
              <span className="text-[11px] font-mono font-bold text-rose-300">
                {crossfadeSeconds === 0 ? 'Tắt' : `${crossfadeSeconds}s`}
              </span>
            </div>
            <p className="text-[10px] text-zinc-400 mb-2 leading-tight">
              Bài kế tiếp bắt đầu trong lúc bài cũ nhỏ dần; bỏ qua với bài liền nhau cùng album.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={10}
                step={1}
                value={crossfadeSeconds}
                onChange={(e) => setCrossfadeSeconds(Number.parseInt(e.target.value, 10))}
                className="flex-1 h-1 accent-rose-500 bg-white/10 rounded-full cursor-pointer"
              />
              <span className="text-[10px] font-mono text-zinc-400 w-10 text-right font-bold">
                {crossfadeSeconds}s
              </span>
            </div>
          </div>

          {/* Speed & Pitch */}
          <div className="p-3 rounded-xl bg-zinc-900/60 border border-white/5 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5">
                <Gauge size={14} className="text-emerald-400" />
                <span className="text-xs font-bold text-white">Tốc độ phát (Speed Rate)</span>
              </div>
              <span className="text-[11px] font-mono font-bold text-emerald-300">
                {playbackRate}x
              </span>
            </div>
            <div className="flex items-center gap-1 my-1">
              {[0.75, 1.0, 1.25, 1.5, 2.0].map((rate) => (
                <button
                  key={rate}
                  onClick={() => setPlaybackRate(rate)}
                  className={`flex-1 py-1 rounded-lg text-[10px] font-bold font-mono transition-all ${
                    playbackRate === rate
                      ? 'bg-emerald-500 text-zinc-950 shadow-sm'
                      : 'bg-zinc-800/80 text-zinc-400 hover:text-white'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between mt-1 pt-1 border-t border-white/5">
              <span className="text-[10px] text-zinc-400">Giữ nguyên cao độ (Preserve Pitch)</span>
              <button
                onClick={() => setPreservesPitch(!preservesPitch)}
                className={`text-[9px] font-bold px-2 py-0.5 rounded-full border transition-all ${
                  preservesPitch
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                    : 'bg-zinc-800 text-zinc-500 border-white/5'
                }`}
              >
                {preservesPitch ? 'BẬT' : 'TẮT (Vinyl)'}
              </button>
            </div>
          </div>
        </div>

          </>
        )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-3 border-t border-white/5 shrink-0">
          {eqTab === 'graphic' ? (
            <button
              onClick={resetEqualizer}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              <RotateCcw size={14} />
              <span>Đặt lại 0dB</span>
            </button>
          ) : <span />}

          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-white text-zinc-950 text-xs font-semibold hover:bg-zinc-200 transition-colors shadow-sm"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
};
