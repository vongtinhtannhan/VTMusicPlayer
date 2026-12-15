import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { LoadingFallback } from './components/ui/LoadingStatus';

// Each window loads only its own UI: the desktop lyric window does not need the app shell.
const App = lazy(() => import('./App'));
const DesktopLyricWindow = lazy(() =>
  import('./components/views/DesktopLyricWindow').then((module) => ({ default: module.DesktopLyricWindow })));

const isDesktopLyric = window.location.hash === '#desktop-lyric';

if (isDesktopLyric) {
  document.documentElement.classList.remove('bg-zinc-950');
  document.documentElement.style.backgroundColor = 'transparent';
  document.body.classList.remove('bg-zinc-950');
  document.body.style.backgroundColor = 'transparent';
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={<LoadingFallback label={isDesktopLyric ? 'Đang mở lời bài hát…' : 'Đang khởi động VT Music Player…'} />}>
      {isDesktopLyric ? <DesktopLyricWindow /> : <App />}
    </Suspense>
  </React.StrictMode>
);
