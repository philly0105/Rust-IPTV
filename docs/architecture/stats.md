# Watch stats

## Top lists

- Channels hidden through channel edits stay in the top lists (stats do not apply `channeledit::by_ref`), unlike favorites and recents. Keep this if the filters are ever unified: stats are history, and only parental hide mode narrows the top lists.

## Reporter

- `src/features/stats/reporter.ts` only reads the player store (`subscribe`, `getState`); it never writes it.
- Keep the core's per-call cap small (300 s) so one bad or repeated request cannot add hours at once. Split a longer flush into several `stats.record` calls in the reporter instead of raising the cap.
