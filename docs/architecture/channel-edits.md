# Channel edits

## Readers

- Every reader that lists, counts, searches or zaps channels must leave out hidden channels.
- Every reader that returns a channel name must show a renamed channel's custom name.
- Each channel-edit clause builder runs one indexed `EXISTS` probe first and returns an empty clause when nothing is hidden, so a source without edits adds no per-row cost.

## Names

- Custom names are not normalised to NFC on purpose: it would need a Unicode normalisation crate.
