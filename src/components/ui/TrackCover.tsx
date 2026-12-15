import React, { useEffect, useRef, useState } from 'react';
import { useTrackCoverUrl, type CoverSource } from '../../utils/trackMedia';

interface TrackCoverProps {
  track?: CoverSource | null;
  /** Rendered size in CSS px, used to pick thumbnail vs. full image. */
  size?: number;
  alt?: string;
  className?: string;
  fallback?: React.ReactNode;
}

function CoverImage({ url, alt, className, fallback }: Pick<TrackCoverProps, 'alt' | 'className' | 'fallback'> & { url: string }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  if (status === 'error') return <>{fallback}</>;
  return <img src={url} alt={alt} loading="lazy" decoding="async" fetchPriority="low"
    onLoad={() => setStatus('ready')}
    onError={() => setStatus('error')}
    className={status === 'loading' ? `${className ?? ''} bg-zinc-800 motion-safe:animate-pulse` : className} />;
}

/** Cover image that loads stored art lazily; shows `fallback` until available. */
export const TrackCover: React.FC<TrackCoverProps> = ({ track, size = 96, alt = '', className, fallback = null }) => {
  const stored = Boolean(track?.coverId && track.source !== 'subsonic' && !track.coverUrl);
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!stored || !ref.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '160px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [stored]);
  const url = useTrackCoverUrl(track, size, !stored || visible);
  const content = url ? <CoverImage key={url} url={url} alt={alt} className={className} fallback={fallback} /> : fallback;
  return stored ? <div ref={ref} className="h-full w-full">{content}</div> : <>{content}</>;
};
