# Subscription status

## Cache (`crates/iptv-core/src/account/`)

- Only one account check per source runs at a time; concurrent callers wait for it and reuse its result instead of asking the panel again.
- The error a failed check stores must never contain a URL or a token.
