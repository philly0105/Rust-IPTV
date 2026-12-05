# Channel edits

## Readers

- Every reader that lists, counts, searches or zaps channels must leave out hidden channels.
- Every reader that returns a channel name must show a renamed channel's custom name.
- Each channel-edit clause builder runs one indexed `EXISTS` probe first and returns an empty clause when nothing is hidden, so a source without edits adds no per-row cost.

## Names

- Custom names are not normalised to NFC on purpose: it would need a Unicode normalisation crate.

## UI refresh

- `EDIT_INVALIDATES` in `src/features/channeledit/edits.ts` must list the same prefixes as `channels.changed` in `DEFAULT_EVENT_INVALIDATION` (`src/api/query.ts`), because a write that sees the event skips its own refresh.
