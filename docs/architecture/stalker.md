# Stalker / Ministra portals

- Bump `stalker::sync::SYNC_VERSION` whenever a change alters the rows a sync writes. It is hashed into the unchanged-refresh fingerprint, and a refresh whose fingerprint matches writes nothing, so without a bump the old rows stay.
- Never log a portal URL, the MAC or the token from `crates/iptv-core/src/stalker/`; log a request only by its `type/action` label.
