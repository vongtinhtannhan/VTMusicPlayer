import React from 'react';
import type { LyricWord } from '../../types';
import { wordFill } from '../../services/lyrics/parsers';

interface KaraokeTextProps {
  text: string;
  progress: number;
  isActive: boolean;
  className?: string;
  activeColorClass?: string;
  inactiveColorClass?: string;
  /** Word timing; with `time`, the active line fills word by word. */
  words?: LyricWord[];
  time?: number;
}

/**
 * Pure-text dual-layer Karaoke sweep renderer.
 * Does NOT use fragile background-clip: text (which causes solid box glitches).
 * Uses two identical text layers with clipPath: inset(...) so words are ALWAYS 100% visible and sharp.
 */
export const KaraokeText: React.FC<KaraokeTextProps> = ({
  text,
  progress,
  isActive,
  className = '',
  activeColorClass = 'text-amber-400',
  inactiveColorClass = 'text-white/80',
  words,
  time,
}) => {
  const displayText = text?.trim() ? text : '♫ • • • ♫';
  const clampedProgress = Math.max(0, Math.min(100, progress));

  if (isActive && words?.length && time !== undefined) {
    // Each word fills on its own timing, so a line that wraps still lights the right word.
    // Syllables of one word (no space between) stay together and never wrap apart.
    const groups: LyricWord[][] = [];
    let group: LyricWord[] = [];
    words.forEach((word, i) => {
      group.push(word);
      if (word.space || i === words.length - 1) { groups.push(group); group = []; }
    });
    return (
      <span className={`inline ${className} select-none`}>
        {groups.map((syllables, g) => (
          <React.Fragment key={g}>
            <span className="whitespace-nowrap">
              {syllables.map((word, s) => {
                const fill = wordFill(word, time) * 100;
                return (
                  <span key={s} className="relative inline-block">
                    <span className={inactiveColorClass}>{word.text}</span>
                    <span
                      aria-hidden="true"
                      className={`absolute inset-0 ${activeColorClass} pointer-events-none drop-shadow-[0_0_16px_rgba(251,191,36,0.7)]`}
                      style={{ clipPath: `inset(0 ${100 - fill}% 0 0)`, WebkitClipPath: `inset(0 ${100 - fill}% 0 0)` }}
                    >
                      {word.text}
                    </span>
                  </span>
                );
              })}
            </span>
            {g < groups.length - 1 ? ' ' : ''}
          </React.Fragment>
        ))}
      </span>
    );
  }

  if (!isActive) {
    return (
      <span className={`inline-block ${className} ${inactiveColorClass} select-none transition-colors duration-200`}>
        {displayText}
      </span>
    );
  }

  return (
    <span className={`relative inline-block ${className} select-none`}>
      {/* 1. Base Layer: Unsung text - always clearly visible with high contrast */}
      <span className={`inline-block ${inactiveColorClass} select-none`}>
        {displayText}
      </span>

      {/* 2. Sweep Layer: Sung text - reveals smoothly from left to right */}
      <span
        aria-hidden="true"
        className={`absolute inset-0 inline-block ${activeColorClass} select-none pointer-events-none drop-shadow-[0_0_16px_rgba(251,191,36,0.7)]`}
        style={{
          clipPath: `inset(0 ${100 - clampedProgress}% 0 0)`,
          WebkitClipPath: `inset(0 ${100 - clampedProgress}% 0 0)`,
        }}
      >
        {displayText}
      </span>
    </span>
  );
};
