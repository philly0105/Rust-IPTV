# Sports (`src/features/sports/`)

## ESPN data

- ESPN sends no `ETag` or `Last-Modified`, so every poll is a full download (about 1 MB of JSON on a busy college Saturday).
- Keep `https:` in `connect-src` and `img-src` in the desktop CSP (`crates/iptv-tauri/tauri.conf.json`) and the server's page CSP (`SITE_CSP` in `crates/iptv-server/src/guard.rs`): the browser itself fetches ESPN's scoreboard and team logos, in server mode too.

## Channel index

- Read channels only through the catalog readers (`catalog.categories`, `catalog.channels`, `catalog.search`) and `epg.grid`. They apply Live TV's filters, so a channel Live TV hides never shows on Sports.
- A known side effect: Live TV's "Hide channels with no quality tag" also hides most per-game event channels, which rarely carry a quality tag.
- `src/lib/channelQuality.ts` is a port of the core's `live::matcher::quality` and must read the same quality from every name, including the skipped "8K" before "EXCLUSIVE". Live TV's quality filter stores the core's reading, so the tags Sports shows have to agree with it.
- A spaced dash alone never makes a matchup, so "US: ESPN - East" and "SNY - Mets" stay networks. The accepted cost is that "ESPN: Knicks - Celtics" also reads as ESPN.

## Stream order

- Among the matches that surely show the game, the quality the name gives ranks above the route (guide, event, team, network): a guide match and a national network show the same broadcast.
- Feeds from abroad go after every home feed, even when their guide confirms the game, because their commentary is mostly in another language.

## Core reads

- Send every core read the page makes through `sportsRead`, never `rpcRaw`, `rpc` or `useRpcQuery` directly. A direct read escapes the page-wide limit.
- `PAGE_READS` must leave at least 3 of the core's database connections (`POOL_MAX` in `crates/iptv-core/src/db/mod.rs`) free for other pages. Change one with the other in mind.
- Keep the fallback `catalog.search` to 2 at once (`FALLBACK_CONCURRENCY`) and to the picked league's games: each search ranks every match in the core before its limit applies, and the core's connections serve every page.

## Playback

- Only a phone opens Live TV's stage after Watch. Wider windows keep playback in the mini player dock on purpose, so several games can be checked in turn.
