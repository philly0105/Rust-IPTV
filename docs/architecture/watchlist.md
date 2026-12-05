# My List (watchlist)

## Backup import

- `import_entries` skips new entries once the list holds 5,000. Merges into existing rows still apply.
- A backup import emits `watchlist.changed` when it applied any My List entry, and always in replace mode.

## UI

- Read My List only through the shared `watchlist.list {}` query (`LIST_KEY`, via `useMyList`), never with other args, because writes patch that cache entry first.
- `watchlist.changed` must invalidate every `watchlist.` query (`DEFAULT_EVENT_INVALIDATION` in `src/api/query.ts`).
- Every My List save passes the base title (`titleBase`) as `snapshot.title` and the year as `snapshot.subtitle`, so a title reads the same wherever it was saved. `myListTarget` builds this for posters; the movie and series detail pages must match it.
