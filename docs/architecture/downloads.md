# Downloads and My Videos

## Provider connections

- IPTV panels count every open file request against the account's `max_connections` and refuse the next one with 401/403, or close the oldest. Every request the download code sends to a provider must count against that source's budget, or a download takes the connection playback needs.
- A running transfer counts at least one held connection on its own source, even while only mirrors fetch; otherwise a queued row started there would only be asked to yield again.

## Queue and stop commands

- `retry` claims the row with the same conditional update as `resume`, so two rapid retry clicks also start one transfer.
- The queue claim and the per-download speed override both write through the serialized database write gate, so a starting task never overwrites a newly saved override with a stale value.
- An attempt's final progress write waits for any periodic write still in flight, so an older byte count never lands last.

## Files on disk

- Open a `.part` only after `symlink_metadata` confirms a regular file, so a symlink planted while the download was paused is never followed.
- A single-stream resume appends to a non-empty `.part` only when a stored validator or recorded total exists and the `206` has a `Content-Range` that starts at the offset with the recorded total. A mismatch discards the `.part`, because a tail cannot be rewritten in place.

## Server mode

- A pinned redirect target gets its client from `http::source_client`, so server mode's trust check applies to the edge host.
- Server mode gives up DNS spreading so the guarded resolver sees every connection.

## Scope

- Downloads keep no metadata snapshot for offline detail pages, unlike the old app; the row's title, subtitle, poster and ref are enough for My Videos.
