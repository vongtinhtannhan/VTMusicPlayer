# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

VT Music Player Pro: a React 19 + Zustand 5 + Tailwind v4 music player (local library, podcasts, radio, Subsonic, lyrics, EQ) that runs both in a browser (Vite) and as a Windows Electron 45 desktop app. Package manager is pnpm. UI strings, README and planning docs are in Vietnamese; keep new user-facing text in Vietnamese.

## Commands

```bash
pnpm dev            # Vite dev server on http://localhost:5173 (browser mode)
pnpm electron       # Electron; unpackaged + NODE_ENV unset => loads http://localhost:5173 (run `pnpm dev` first)
                    # set NODE_ENV=production to load dist/index.html instead (what start-electron.bat does)
pnpm build          # tsc (type-check only, noEmit) + vite build -> dist/
pnpm dist           # build + electron-builder --win -> release/ (MSI x64)
pnpm audio:build    # recompile electron/native/AudioEndpoints.exe from AudioEndpoints.cs (needs .NET Framework csc.exe)
npx tsc --noEmit    # type-check only (covers src/ only); there is no linter configured
node --check electron/main.cjs   # electron/*.cjs is not type-checked; this only catches syntax errors
```

Tests (Node built-in test runner, single file):

```bash
node --test tests/plan-regressions.cjs
node --test --test-name-pattern "B01" tests/plan-regressions.cjs   # run one test by ID/name
node --test tests/new-features.cjs tests/audit-2026-12.cjs tests/speed-2026-12.cjs   # the other suites
node tests/performance-audit.cjs                                   # synthetic timing measurements
```

`tests/electron-profile.cjs` profiles the production Electron app; run it only against a copy of `userData` (see its header).

The `.bat` launchers call the tools in `node_modules` with `node` directly, some using a Codex-bundled Node on `PATH`. `.claude/launch.json` has two Vite preview configs: `vite-electron-dev` (5173) and `vite-test` (5199, browser mode only).

## Architecture

**Two processes, one bridge.** `electron/main.cjs` (CommonJS) owns windows, IPC handlers, global shortcuts (Ctrl+Alt+Space/Left/Right/Up/Down/M), Discord RPC, the web remote (`web-remote.cjs` + `remote-page.html`), and Windows audio output / exclusive mode via mpv (`windows-audio.cjs`, `exclusive-audio.cjs`, `native/AudioEndpoints.exe`). `electron/preload.cjs` exposes everything as `window.electronAPI`, typed in `src/types/index.ts`. Every renderer feature must work when `window.electronAPI` is undefined (browser mode), so guard Electron-only calls.

**IPC trusts only the app's own page.** `isTrustedRenderer` accepts `dist/index.html`, or `localhost:5173` when unpackaged, so Electron dev on any other port fails those checks. Exclusive mode needs a user-installed `mpv.exe` (not bundled; the app can install it through WinGet).

**File access is permission-gated.** The main process only serves disk files the user granted: folders picked via `select-music-folder` (`authorizedMusicRoots`) or files dropped and authorized via `authorize-audio-file` (`authorizedMusicFiles`). Library audio is streamed through the privileged custom `vtmedia:` protocol (`protocol.handle('vtmedia', …)`), which is also whitelisted in the CSP in `index.html`. Grants are in-memory and re-established on startup from the saved folder list. When adding IPC that touches the filesystem, go through these checks.

**Metadata parsing runs off the UI thread.** In Electron, `metadata-jobs.cjs` queues jobs into a `worker_threads` worker (`metadata-worker.cjs`, using `music-metadata`). For packaged builds, `build/build-audio-helper.cjs` (electron-builder `beforePack`) bundles that worker with esbuild into `dist/electron-metadata-worker.cjs`, which is `asarUnpack`ed. If you change the worker's dependencies, packaging depends on that bundle step: `node_modules` is excluded from the package (`build.files`), so nothing else in `electron/` may require an npm package (test T7). MP3/AAC length comes from `mpeg-duration.cjs`, because `music-metadata` with `duration: true` is extremely slow on files without a Xing header. In the browser, `src/workers/musicMetadata.worker.ts` does the equivalent job, and `src/services/audioHeaderParser.ts` is a hand-written FLAC/WAV/MP3 header parser.

**Renderer entry.** `src/main.tsx` renders either `App` or, when the hash is `#desktop-lyric`, the separate transparent `DesktopLyricWindow` (a second BrowserWindow kept in sync over IPC). `App.tsx` switches views (`components/views/`) and modals (`components/modals/`); there is no router.

**State = Zustand stores in `src/stores/`, persisted to IndexedDB through `idb-keyval`** (separate named DBs for audio blobs, covers, loudness, and quality results; other stores use the default store). Small UI preferences and a few lists (prefs, favorite albums, custom radio stations) use `localStorage` instead. Stores call each other directly through `useXStore.getState()`. Key ones:
- `usePlayerStore`: playback orchestration (load/play/pause, crossfade decisions, scrobble, stats, media session, colour extraction, loudness gain). It drives the singleton `audioEngine`.
- `useLibraryStore`: tracks, folders, rescans, and transactional library writes.
- `useQueueStore`: queue entries are addressed by `queueEntryId`, not index (async saves can shift indices).

**Audio engine** (`src/services/audioEngine.ts`): two `HTMLAudioElement` "decks" for crossfade feed a Web Audio graph (10-band EQ, parametric EQ biquad chains that cross-fade on rebuild, loudness/ReplayGain gain, and a limiter with Chromium make-up gain undone). The player store assigns `on*` handlers that follow the active deck. Exclusive-mode output bypasses this graph and goes through mpv in the main process.

**Pure DSP/parsing modules** are kept dependency-free so the tests can load them: `services/loudness/ebur128.ts` (BS.1770 / EBU R128), `services/peq/` (biquad, AutoEQ, Equalizer APO import/export), `services/quality/` (FFT-based fake-lossless / fake hi-res detection), `services/lyrics/parsers.ts` (LRC, enhanced LRC, TTML), `services/m3u.ts`, and `utils/crossfade.ts`.

## Tests

The suites share `tests/helpers.cjs`, whose `load()` transpiles individual `src/` TypeScript files with the `typescript` API and runs them in a `vm` context. Each `require` must be supplied as an explicit mock (missing mocks fail with "Missing mock for …"), and `idb-keyval` is replaced by an in-memory `storage()` helper. When a module under test gains a new import, add a mock for it in the test's `load(...)` call. Test names start with IDs (B01, F04, Q03, …) that match the fix/optimisation plans in `docs/` (`KE-HOACH-*.md` / `PHAN-TICH-*.md` / `BAO-CAO-*.md`).

## Conventions

- Path alias `@/*` → `src/*`.
- New plans and reports go in `docs/`. `temp/` holds retired files and old build output; nothing may depend on it.
- The app version comes only from `package.json` and is injected as `__APP_VERSION__` by `vite.config.ts`. Bump it there and keep the README badge in sync.
- `guide.html` (the user guide) ships with the app via `extraFiles`. `public/guide.html` is its browser-mode copy and must be identical (test D10-R05).
- The installer is MSI only; `build/msi-desktop-shortcut.cjs` patches electron-builder's WiX project (`msiProjectCreated` hook) and fails the build if the template changes.
- The update check (`src/services/updateCheck.ts`) compares the `package.json` version with the version name on the VT app store; its `PACKAGE_NAME` must match the store entry exactly.
