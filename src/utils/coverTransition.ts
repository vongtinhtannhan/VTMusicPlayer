import { flushSync } from 'react-dom';
import { useNowPlayingStore, type NowPlayingTab } from '../stores/useNowPlayingStore';
import { motionOff } from './motion';

/** The player bar cover and the Now Playing cover carry these attributes. */
const BAR_COVER = '[data-bar-cover]';
const FULL_COVER = '[data-now-playing-cover]';
const NAME = 'vt-cover';
/** Now Playing loads on demand; give up on the shared cover when it takes longer than this. */
const TARGET_TIMEOUT_MS = 400;

let running = 0;
/** While true the page change is animated by the browser, so views skip their own entrance. */
export const isCoverTransitionRunning = () => running > 0;

const find = (selector: string) => document.querySelector<HTMLElement>(selector);

/** requestAnimationFrame does not run while a view transition waits for its new state. */
async function waitForElement(selector: string): Promise<HTMLElement | null> {
  const deadline = performance.now() + TARGET_TIMEOUT_MS;
  for (;;) {
    const element = find(selector);
    if (element || performance.now() > deadline) return element;
    await new Promise((resolve) => { setTimeout(resolve, 16); });
  }
}

/** Run `update` while the cover flies from `from` to `to`; without support, just run it. */
function moveCover(from: string, to: string, update: () => void): void {
  const source = find(from);
  if (!source || motionOff() || document.hidden || !document.startViewTransition) {
    update();
    return;
  }
  let target: HTMLElement | null = null;
  source.style.viewTransitionName = NAME;
  running++;
  const transition = document.startViewTransition(async () => {
    // Both covers can be in the page at once, and a name may be used only once.
    source.style.viewTransitionName = '';
    flushSync(update);
    target = await waitForElement(to);
    if (target) target.style.viewTransitionName = NAME;
  });
  transition.ready.catch(() => { /* skipped: the update has still been applied */ });
  void transition.finished.catch(() => {}).finally(() => {
    running--;
    source.style.viewTransitionName = '';
    if (target) target.style.viewTransitionName = '';
  });
}

export function openNowPlaying(tab?: NowPlayingTab): void {
  if (useNowPlayingStore.getState().isOpen) return;
  moveCover(BAR_COVER, FULL_COVER, () => useNowPlayingStore.getState().open(tab));
}

export function closeNowPlaying(): void {
  if (!useNowPlayingStore.getState().isOpen) return;
  moveCover(FULL_COVER, BAR_COVER, () => useNowPlayingStore.getState().close());
}
