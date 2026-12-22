import React from 'react';
import { Star } from 'lucide-react';
import { pop } from '../../utils/motion';

interface StarRatingProps {
  rating?: number;
  onChange: (rating: number) => void;
  size?: number;
  label: string;
  className?: string;
  /** Leave the icons out while the control is invisible; its size stays the same. */
  bare?: boolean;
}

/** 5 sao có thể bấm; bấm lại đúng số sao hiện tại sẽ bỏ chấm. */
export const StarRating: React.FC<StarRatingProps> = React.memo(({ rating = 0, onChange, size = 12, label, className = '', bare = false }) => (
  <span role="radiogroup" aria-label={`Đánh giá: ${label}`} className={`inline-flex items-center gap-0.5 ${className}`}>
    {[1, 2, 3, 4, 5].map((value) => (
      <button
        key={value}
        type="button"
        role="radio"
        aria-checked={rating === value}
        aria-label={`${value} sao`}
        title={rating === value ? 'Bỏ đánh giá' : `${value} sao`}
        onClick={(e) => {
          e.stopPropagation();
          if (rating !== value) {
            const stars = e.currentTarget.parentElement?.children ?? [];
            for (let i = 0; i < value; i++) pop(stars[i]?.firstElementChild, i * 30);
          }
          onChange(rating === value ? 0 : value);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        className={`p-0 leading-none transition-colors ${value <= rating ? 'text-amber-400' : 'text-zinc-600 hover:text-amber-300'}`}
      >
        {bare
          ? <span aria-hidden="true" className="block" style={{ width: size, height: size }} />
          : <Star size={size} className={value <= rating ? 'fill-current' : ''} />}
      </button>
    ))}
  </span>
));
StarRating.displayName = 'StarRating';
