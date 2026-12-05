# Screenshots

- Every way to take a screenshot reaches `src/features/player/screenshot.ts` through `import()` or a `lazyPart`, so the capture code loads on first use and stays out of the player's chunk.
- `MAX_SCREENSHOT_BYTES` and `MAX_TITLE_CHARS` in `src/features/player/screenshot.ts` must equal the same-named constants in `crates/iptv-core/src/screenshot/mod.rs`. The UI sends a PNG over the byte limit as JPEG so the core never refuses a frame for size, and both modes cut titles at the same length.
- Streams played through hls.js, shaka or mpegts.js (MSE, so raw MPEG-TS too) never taint the canvas. Only a direct `src` load from another origin without CORS headers can, so look there when a built-in player screenshot fails with a `SecurityError`.
