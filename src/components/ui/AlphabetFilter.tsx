import React from 'react';

const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];

interface AlphabetFilterProps {
  /** Các chữ cái thực sự có mục (chữ không có sẽ bị mờ). */
  available: ReadonlySet<string>;
  /** Chữ đang lọc; null = Tất cả. */
  selected: string | null;
  onSelect: (letter: string | null) => void;
}

/** Hàng lọc theo chữ cái đầu: Tất cả, #, A–Z. Bấm lại chữ đang chọn để bỏ lọc. */
export const AlphabetFilter: React.FC<AlphabetFilterProps> = ({ available, selected, onSelect }) => (
  <div className="flex flex-wrap items-center gap-1 mb-5" role="group" aria-label="Lọc theo chữ cái đầu">
    <button
      type="button"
      onClick={() => onSelect(null)}
      aria-pressed={selected === null}
      className={`px-3 h-7 rounded-full text-[11px] font-semibold transition-colors ${
        selected === null ? 'bg-white text-zinc-950' : 'bg-zinc-900 text-zinc-400 hover:text-white hover:bg-zinc-800'
      }`}
    >
      Tất cả
    </button>
    {LETTERS.map((letter) => {
      const enabled = available.has(letter);
      const active = selected === letter;
      return (
        <button
          key={letter}
          type="button"
          disabled={!enabled}
          onClick={() => onSelect(active ? null : letter)}
          aria-pressed={active}
          className={`min-w-7 h-7 px-1.5 rounded-full text-[11px] font-semibold transition-colors ${
            active
              ? 'bg-rose-500 text-white'
              : enabled
                ? 'bg-zinc-900 text-zinc-300 hover:text-white hover:bg-zinc-800'
                : 'text-zinc-700 cursor-default'
          }`}
        >
          {letter}
        </button>
      );
    })}
  </div>
);
