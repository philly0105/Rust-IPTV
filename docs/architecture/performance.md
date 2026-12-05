# Data and bundle performance

## Query cache

- A write that the core does not follow with a change event must call `invalidate(prefix)` (`src/api/query.ts`) for its own queries. Remounts read the cache until the command's stale time in `QUERY_TIMINGS` passes, so a missed invalidation shows stale data until then.
- Do not pass a finite `staleTime` to a `settings.get` reader. Its default is never stale because `settings.changed` events and every write keep the cache current; a finite one refetches settings on page visits.

## Prefetch

- The TMDB rail's search prefetch (`useSearchPrefetchIntent`) must send exactly the `catalog.search` args `SearchPage` sends for its first page, so the click reads the cache. Change both together.
- `DashboardPage` builds its rail query arguments with the `home*Args` builders in `src/api/bootPrefetch.ts`, so its queries join the boot prefetch's requests instead of waiting for the route chunk and two renders.

## Keeping code out of the entry chunk

- New pages go in route chunks: use `lazy` in the feature's `routes.tsx`.
- Dialogs and hosts that show on demand load behind `import()`, as `CommandPalette`, `ShortcutOverlay`, `ParentalGateHost` and `RecordingWatcher` do.
- Do not import the `@/features/player` barrel, or anything that reaches `@/features/player/store`, from a module the shell loads statically. Load it with `import()`, as `ShellLayout` and `effects.ts` do.
- `src/api/bootPrefetch.ts` is in the entry chunk, so it must not import page code. A page whose logic the boot prefetch needs registers it as its module loads, as the guide does with `setGuideGridPrefetch`.
- Only the entry chunk may be named `index-*.js`, because `pnpm size:check` budgets every chunk with that name. `chunkFileName` in `vite.config.ts` names lazy barrel chunks after their folder (`player-index-*.js`) for this reason.
- To find out why a module is in the entry, build with a small Rollup plugin that records `getModuleInfo(id).importers` for the entry's modules, then follow the importers back to `src/main.tsx`.

## Rendering

- Keep the first root render one unsliced task. Slicing it shortens the longest boot task but made Home about 135 ms later.
- Do not opt Home or the Movies landing into transition reads (`TransitionReads`, `transition: true`): where many answers land together, transitions delayed content and restarted renders.
- If Live's page readers move to transitions, keep the digit-entry and locate paths synchronous. With transition readers, a channel number confirmed with Enter was acted on twice in about half the runs of `live.test.tsx`, and the guide marked the wrong row for a search hit.
