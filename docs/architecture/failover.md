# Smart reconnect and live failover

- The live alternates cache in `src/features/player/failover.ts` is not a React Query entry, so the shell's invalidation never reaches it. A setting that changes `live.alternates` results must clear it too, as `bindLiveFailover` does when `liveQualityKey` changes.
- The Rust matcher (`crates/iptv-core/src/live/matcher.rs`) strips country and group prefixes by the same rules as the UI's `stripCountryPrefix` (`src/lib/channelName.ts`); change both together.
