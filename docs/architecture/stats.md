# Watch stats

## Top lists

- Channels hidden through channel edits stay in the top lists (stats do not apply `channeledit::by_ref`), unlike favorites and recents. Keep this if the filters are ever unified: stats are history, and only parental hide mode narrows the top lists.

## Reporter

- `src/features/stats/reporter.ts` only reads the player store (`subscribe`, `getState`); it never writes it.
- `MAX_RECORD_SECONDS` and `MAX_TITLE_CHARS` in `reporter.ts` must equal the constants of the same name in `crates/iptv-core/src/stats/mod.rs`. A larger value in the reporter makes the core reject the call as `invalid`, and the reporter drops failed flushes without retrying, so that time is lost.
- Keep the core's per-call cap small (300 s) so one bad or repeated request cannot add hours at once. Split a longer flush into several `stats.record` calls in the reporter instead of raising the cap.
