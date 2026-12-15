import { Component, lazy, Suspense, type ReactNode } from 'react';
import type { Track } from '../../types';

const AudioSpecsModal = lazy(() => import('./AudioSpecsModal').then((module) => ({ default: module.AudioSpecsModal })));

function ModalStatus({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div role="dialog" aria-modal="true" aria-label="Thông số âm thanh" className="fixed inset-0 z-50 grid place-items-center bg-black/75">
      <div className="flex items-center gap-4 rounded-xl bg-zinc-900 p-5 text-sm text-white">
        <span role="status">{children}</span>
        <button type="button" className="underline" onClick={onClose}>Đóng</button>
      </div>
    </div>
  );
}

class SpecsErrorBoundary extends Component<{ children: ReactNode; onClose: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <ModalStatus onClose={this.props.onClose}>Không thể mở thông số âm thanh.</ModalStatus>
      : this.props.children;
  }
}

export function LazyAudioSpecsModal({ track, isOpen, onClose }: {
  track: Track | null;
  isOpen: boolean;
  onClose: () => void;
}) {
  if (!track || !isOpen) return null;
  return (
    <SpecsErrorBoundary onClose={onClose}>
      <Suspense fallback={<ModalStatus onClose={onClose}>Đang tải thông số âm thanh…</ModalStatus>}>
        <AudioSpecsModal key={track.id} track={track} isOpen onClose={onClose} />
      </Suspense>
    </SpecsErrorBoundary>
  );
}
