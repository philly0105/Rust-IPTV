# Sports (`src/features/sports/`)

## ESPN data

- ESPN sends no `ETag` or `Last-Modified`, so every poll is a full download (about 1 MB of JSON on a busy college Saturday).

## Channel index

- Sports reads channels through Live TV's filters, so Live TV's "Hide channels with no quality tag" also hides most per-game event channels, which rarely carry a quality tag.
- A spaced dash alone never makes a matchup, so "US: ESPN - East" and "SNY - Mets" stay networks. The accepted cost is that "ESPN: Knicks - Celtics" also reads as ESPN.

## Stream order

- Among the matches that surely show the game, the quality the name gives ranks above the route (guide, event, team, network): a guide match and a national network show the same broadcast.
- Feeds from abroad go after every home feed, even when their guide confirms the game, because their commentary is mostly in another language.

## Core reads

- Send every core read the page makes through `sportsRead`, never `rpcRaw`, `rpc` or `useRpcQuery` directly. A direct read escapes the page-wide limit.
- Keep the fallback `catalog.search` to 2 at once (`FALLBACK_CONCURRENCY`) and to the picked league's games: each search ranks every match in the core before its limit applies, and the core's connections serve every page.

## Playback

- Only a phone opens Live TV's stage after Watch. Wider windows keep playback in the mini player dock on purpose, so several games can be checked in turn.
