import React, { useEffect, useState } from 'react';

/** How long the old cover may stand in while the new one is read from storage. */
const PENDING_MS = 500;

interface CoverFadeProps {
  src: string;
  /** The track has a cover, but its image is not available yet. */
  pending?: boolean;
  alt?: string;
  className?: string;
  /** Shown when there is no cover. */
  fallback: React.ReactNode;
}

/** Cover image that fades from the previous track's cover to the new one. Needs a positioned parent. */
export const CoverFade: React.FC<CoverFadeProps> = ({ src, pending = false, alt = '', className = '', fallback }) => {
  const [shown, setShown] = useState({ current: src, previous: '' });
  const [expired, setExpired] = useState(false);
  const waiting = !src && pending && !expired;

  if (src !== shown.current && !waiting) setShown({ current: src, previous: src ? shown.current : '' });

  useEffect(() => {
    setExpired(false);
    if (src || !pending) return;
    const timer = window.setTimeout(() => setExpired(true), PENDING_MS);
    return () => window.clearTimeout(timer);
  }, [src, pending]);

  if (!shown.current) return <>{fallback}</>;
  return (
    <>
      {shown.previous && <img key={shown.previous} src={shown.previous} alt="" aria-hidden className={`absolute inset-0 ${className}`} />}
      <img
        key={shown.current}
        src={shown.current}
        decoding="async"
        alt={alt}
        className={`${shown.previous ? 'vt-cover-in relative' : ''} ${className}`}
        onAnimationEnd={() => setShown((now) => ({ ...now, previous: '' }))}
      />
    </>
  );
};
