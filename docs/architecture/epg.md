# EPG (XMLTV)

## Storage and refresh

- Every query that serves guide data through a join on `epg_sources` must filter `enabled = 1 AND origin <> STAGING_ORIGIN`, so disabled feeds and a running refresh's staged rows never reach a reader. The search index build is exempt: it indexes every feed, and searches filter feeds when they run (`search_feeds`).
- Programmes are keyed by feed URL text, so each refresh deletes and rewrites the feed's rows in one IMMEDIATE transaction, then rebuilds the search index for every feed. The planned fix is an integer feed id: swap a refresh in by repointing the URL, and keep the search index per feed.

## Guide shift

- A guide shift set to correct an XMLTV feed also moves the Xtream and Stalker provider guides, and catch-up URLs are built from the shifted start, so panel catch-up asks for the wrong hour. The fix is undecided: keep the provider's own times for its guide, or carry the provider's original start with each programme and build catch-up URLs from it.

## Now/next

- `LivePage`'s `epg.nowNext` call for the playing channel and the one in `src/features/player/nowNext.ts` must build identical args, so they share one query key and a zap asks the core once. Both keep the default `withDescription` because the ribbon shows descriptions.

## /epg grid

- No CSS rule or class selector may depend on the scroller's `data-guide-scrolling` gesture marker. An ancestor-dependent hover selector on it made every tile restyle at the start and end of each gesture.
- Don't show per-feed match counts. Matching includes the fuzzy name match, so counting would mean resolving every channel of every source.
- Per-frame title transforms and making more titles natively sticky both raised frame cost; don't retry them.

## Profiling grid scrolling

- Sample intermediate positions between wheel notches as well as frame intervals. Synthetic events delivered once per animation frame cannot reveal wheel-step judder, and measuring only the first frame misses an idle-time buffer replacement.
- Profile with screenshot tracing off, startup work kept apart from steady scrolling, and no builds or unit tests running at the same time.
- Read both wall time and thread CPU time in traces. A long wall-time interval can be mostly idle: one 2 s layout interval used 1 ms of CPU.
- Frame intervals measured on a test fixture are not frame-rate guarantees on other devices.
