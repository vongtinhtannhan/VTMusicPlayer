import React, { useEffect, useRef } from 'react';
import { audioEngine } from '../../services/audioEngine';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useAudioOutputStore } from '../../stores/useAudioOutputStore';

interface AudioVisualizerProps {
  barCount?: number;
  className?: string;
}

export const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
  barCount = 12,
  className = 'h-5',
}) => {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const containerRef = useRef<HTMLDivElement>(null);
  const mode = useAudioOutputStore((state) => state.status.mode);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const bars = Array.from(container.children) as HTMLElement[];
    const reset = () => bars.forEach((bar) => { bar.style.transform = 'scaleY(0.15)'; });
    reset();
    if (!isPlaying || mode === 'exclusive' || mode === 'opening') return;

    let timer: number | undefined;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    };
    const render = () => {
      const freq = audioEngine.getFrequencyData();
      const step = Math.max(1, Math.floor(freq.length / barCount));
      for (const [i, bar] of bars.entries()) {
        const height = Math.max(15, Math.round((freq[i * step] || 0) * 100 / 255));
        const transform = `scaleY(${height / 100})`;
        if (bar.style.transform !== transform) bar.style.transform = transform;
      }
    };
    const sync = () => {
      if (document.hidden || motion.matches || !container.clientWidth || !container.clientHeight) {
        stop();
        reset();
      } else if (timer === undefined) {
        render();
        timer = window.setInterval(render, 33);
      }
    };
    const observer = new ResizeObserver(sync);
    observer.observe(container);
    document.addEventListener('visibilitychange', sync);
    motion.addEventListener('change', sync);
    sync();

    return () => {
      stop();
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion.removeEventListener('change', sync);
    };
  }, [isPlaying, barCount, mode]);

  return (
    <div
      ref={containerRef}
      className={`flex items-end gap-[2px] ${className}`}
      aria-hidden="true"
    >
      {Array.from({ length: barCount }).map((_, i) => (
        <span
          key={i}
          className="h-full w-[2.5px] origin-bottom rounded-full bg-gradient-to-t from-rose-500 to-indigo-400 transition-transform duration-75 ease-out"
          style={{ transform: 'scaleY(0.15)' }}
        />
      ))}
    </div>
  );
};
