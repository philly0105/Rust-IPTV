# Screenshots

- Streams played through hls.js, shaka or mpegts.js (MSE, so raw MPEG-TS too) never taint the canvas. Only a direct `src` load from another origin without CORS headers can, so look there when a built-in player screenshot fails with a `SecurityError`.
