# Players

## Embedded mpv

- Windows runs embedded mpv as a separate `mpv.exe --wid` process over JSON IPC, not libmpv in process: a crash in mpv or a GPU driver cannot take the app down, and mpv stays an optional drop-in, which keeps the installer small.
- macOS loads libmpv in process through its render API, because `mpv --wid` cannot host a separate mpv process inside an AppKit view. The accepted cost is that a libmpv or decoder crash can end the app.
- The macOS renderer uses OpenGL despite Apple's deprecation, because it is the GPU render API libmpv supports on macOS.

## External players

- With `settings.playerReuseInstance`, the app kills the external player it started last before a new launch, VLC included, although VLC also gets `--one-instance --playlist-enqueue`: the running VLC would only enqueue the channel and the handed-off launch exits at once, so the watcher would report an exit while the old, untracked VLC plays on.

## Bundled mpv (`vendor/mpv`)

- Take the Windows build from shinchiro's mpv-winbuild-cmake releases. The `-v3` builds need AVX2; on CPUs without it use the plain `x86_64` build.
- Do not use the `mpv-dev-*` archive: it is libmpv for developers.
- When you swap in a different mpv build, update `vendor/mpv/LICENSE.txt`, the GPL licence and source notice shipped beside `mpv.exe`, to name that build's mpv version and commit, FFmpeg commit and libplacebo version, with the source links at those commits.

## Built-in engines

- Both CSPs (`tauri.conf.json` and the server's `SITE_CSP`) must allow `worker-src 'self' blob:`: hls.js loads its transmux worker from a same-origin script URL, and mpegts.js builds its worker from a blob URL.
- `patches/mpegts.js@1.8.2.patch` must change `dist/mpegts.js` as well as the package source, because the app loads that bundle, not the source.
- To change the mpegts.js patch: run `node tools/prepare-mpegts.mjs` to get a patched checkout in the gitignored `vendor/mpegts.js`, edit it, rebuild its bundle, regenerate the source and bundle hunks in the patch, update the patch hash in `pnpm-lock.yaml`, and reinstall so `node_modules/mpegts.js/dist/mpegts.js` matches.
- When upgrading mpegts.js, rebase the fork changes and regenerate the patch against the new package version.
- Keep mpegts.js lazy loading on for non-live MPEG-TS: without it mpegts.js loads until the SourceBuffer is full (about 150 MB in Chromium) and suspends on BUFFER_FULL with nothing to resume it, so playback stalls.
- The development timeshift trace (`scratch/timeshift-debug.log`, written through a local Vite endpoint) must never record stream URLs, which can carry Xtream credentials.
- Player components read what they lay out from the store as primitives, not the whole item, so a zap re-renders only the parts whose values changed.
- Keep the zap's early stream lookup (`startEarlyLookup`) even though the loopback mock shows no first-frame gain: it pays off when the provider's lookup is slower than the press's render, as a Stalker portal's `create_link` often is.

## Sleep timer and zap banner

- The `Z` shortcut's readout lives in `sleepReadout.ts`, not `components/SleepTimer.tsx`, so the shortcut works without loading the timer's UI.
- `ZapBanner` and the sleep timer components stay out of the main chunk: they load through `lazyPart` (`components/lazyParts.tsx`) or from a module that is itself a lazy part.

## Parental gate

- `ensurePlaybackAllowed` in `parentalHook.ts` is the player's one parental gate point.
- In Hide mode a zap onto a hidden channel never names it: no number or name on the tuner OSD or the banner.
