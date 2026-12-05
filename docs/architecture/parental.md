# Parental controls

## PIN handling

- Every PIN argument is an `rpc::Pin`, and every argument struct that holds one is wrapped in `Obj`. The router logs every error message and serde quotes bad values, so anything else can leak a mistyped PIN into the log.
- Every PIN check, including lock removal through `setLocked` and `setLockedMany` and the current PIN in `setPin`, goes through `parental::verify` with `Runtime.write` held, so concurrent wrong PINs all count and every PIN command honours the lockout.

## Hide mode in the core

- Every catalog and user-state reader calls `parental::hide_filter` and applies its result. The call also runs the lazy unlock-expiry check.
- Every command that takes an `ItemRef` directly to open or play content (provider detail commands, stream and catch-up URL commands) calls `parental::refuse_hidden` before resolving the ref, so a remembered route, the zap history or a resume record cannot open a hidden title.
- Every catalog sort index keeps `category_id`, so the hide-mode category test and `count(*)` stay index-only.
- The `stalker_items` row cap never evicts the row of a title in favorites, recent, playback positions or the watchlist. Stalker movies and series are never in `items`, so parental controls read their category from that row.

## Removing sources

- A new path that deletes sources wholesale calls `parental::require_unlocked` before changing anything, as backup Replace does. Locks cascade with their source, so without the check a locked app could shed every lock.

## UI

- `FILTERED_PREFIXES` in `src/features/parental/status.ts` covers every cached query whose core handler applies hide mode (`hide_filter`, `parental::hidden` or `refuse_hidden`); otherwise a just-locked title can come back from the cache. Stream and catch-up URL commands are exempt because they are never cached.
- Code outside the parental and settings features imports parental helpers from submodules such as `@/features/parental/gate`, never from the `@/features/parental` barrel. The barrel also exports `ParentalSection`, which pulls the settings components into the importer's first load.
