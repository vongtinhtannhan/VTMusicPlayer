import React from 'react';
import { accentPalette } from '../../utils/accent';

interface CinematicBackdropProps {
  /** Blurred cover shown underneath; cross-fades when it changes. */
  coverUrl?: string | null;
  /** Dominant colour of the track (any CSS colour). */
  color?: string | null;
  /** Animations pause when false, so a paused track gives a still frame. */
  playing: boolean;
  /** Add letterbox bars that slide in once (used by the full-screen visualizer). */
  letterbox?: boolean;
  /** Orbs and beams follow the `--vt-beat` CSS variable (0..1) set on an ancestor. */
  reactive?: boolean;
  className?: string;
}

/**
 * Layered, slow-moving background: Ken Burns cover, drifting colour orbs, a rotating light fan,
 * vignette and film grain. Pure CSS (see `.vt-cine-*` in index.css): no per-frame JS.
 */
export const CinematicBackdrop: React.FC<CinematicBackdropProps> = ({
  coverUrl,
  color,
  playing,
  letterbox = false,
  reactive = false,
  className = '',
}) => {
  const c = accentPalette(color).base;
  return (
    <div
      aria-hidden
      data-paused={playing ? 'false' : 'true'}
      data-reactive={reactive ? 'true' : 'false'}
      className={`vt-cine ${className}`}
      style={{ ['--vt-c' as string]: c }}
    >
      {coverUrl && <img key={coverUrl} src={coverUrl} alt="" className="vt-cine-cover" />}
      <div className="vt-cine-orb vt-cine-orb-a" />
      <div className="vt-cine-orb vt-cine-orb-b" />
      <div className="vt-cine-orb vt-cine-orb-c" />
      <div className="vt-cine-beam" />
      <div className="vt-cine-shade" />
      <div className="vt-grain absolute inset-0" />
      {letterbox && (
        <>
          <div className="vt-cine-bar vt-cine-bar-top" />
          <div className="vt-cine-bar vt-cine-bar-bottom" />
        </>
      )}
    </div>
  );
};
