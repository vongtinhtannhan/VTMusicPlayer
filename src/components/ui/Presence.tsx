import React, { useEffect, useState } from 'react';
import { motionOff } from '../../utils/motion';

/** Must match the exit animations under [data-closing] in index.css. */
const EXIT_MS = 180;

/** Keeps a dialog mounted for its short exit animation after `open` turns false. */
export const Presence: React.FC<{ open: boolean; children: React.ReactNode }> = ({ open, children }) => {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open || !mounted) return;
    const timer = window.setTimeout(() => setMounted(false), motionOff() ? 0 : EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  if (!open && !mounted) return null;
  // inert: a closing dialog takes no clicks or keys and gives its focus up at once.
  return (
    <div className="contents" inert={!open} data-closing={open ? undefined : ''}>
      {children}
    </div>
  );
};
