# Tsrust IPTV for Roku

A sideloadable Roku channel that does what the Tsrust IPTV desktop app does, as far as a Roku can,
with no server: it loads M3U playlists, Xtream Codes accounts and Stalker portals itself and is
driven entirely by the Roku remote. [docs/design.md](docs/design.md) is the design every part is
built against.

Status: every screen and all three provider types are built and pass their tests in the
BrightScript interpreter. Nothing has run on a real Roku yet, so expect device fixes after the
first sideload (design.md, Testing, lists what still needs a device to confirm).

## What it does

- **Sources**: add M3U playlists (with an optional XMLTV guide address), Xtream accounts and
  Stalker portals, typed with the remote or sent from a phone. Edit, refresh and delete them;
  catalogs refresh by themselves every 12 hours.
- **Home**: the newest thing to resume or watch, then rails for Continue watching, Favorite
  channels (with what's on), Recently watched channels, My List, and recently added movies and
  series.
- **Live TV**: groups (Favorites and Recently watched first), channels with number, logo,
  what's on and its progress, a preview player, then full screen with zapping.
- **TV guide**: a two-hour grid with a now line, day jumps and catch-up on archived channels.
- **Movies and Series**: categories, a poster grid with sort and filters, detail pages, resume,
  watched marks and Up next.
- **Search** across every source's channels, movies and series; **Library** for favorites,
  My List, Continue watching and Recently watched.
- **Player**: banner with now and next, channel list and mini guide over the picture, last
  channel, audio and subtitle tracks, sleep timer, stream info.
- **Parental controls**: a PIN, locked groups, channels and titles, auto-locked adult groups,
  and either hiding locked things or asking for the PIN.
- **Settings**: playback, start screen (including the last channel), clock, accent colour,
  quality filter, parental controls, refresh and cache, storage use, reset.

## On the remote

Everywhere:

- **Left** from the leftmost column opens the menu (Home, Live TV, Guide, Movies, Series, Search,
  Library, Sources, Settings); **Right** or **Back** closes it.
- **Back** goes back a screen, to Home from another menu screen, and asks before leaving the
  channel on Home.
- **\*** (Options) opens a menu for whatever is focused: favorite, My List, hide, lock, mark
  watched, refresh.
- **Rewind / Fast forward** jump a page in lists and grids.
- Every screen shows its keys along the bottom.

Per screen:

| Screen | Keys |
| --- | --- |
| Home | Up/Down between rails, Left/Right along a rail, OK opens or plays, Play plays or resumes, \* the item's menu |
| Live TV | OK on a group opens it; OK on a channel previews it, OK again (or Play) goes full screen; \* favorite, hide, lock, refresh |
| Guide | arrows move through channels and time, OK plays what's on (or catch-up on an ended programme of an archived channel, details otherwise), Play watches live, Rewind/Fast forward a day back or ahead, Replay back to now, \* more |
| Movies, Series | Right from the categories into the grid, OK opens a title, Play plays a movie from where you left off, \* My List, watched, sort, decade, Hide watched, source |
| Movie, Series pages | Left/Right across the buttons, Down to seasons and episodes (series), Play plays, \* more |
| Search | type on the on-screen keyboard (results appear as you type), \* opens the Roku keyboard (voice on remotes with a microphone) |
| Library | Left/Right through the tabs, \* removes an item, Clear empties a list |
| Sources | OK on a source for Refresh, Edit and Delete; Play refreshes; the last row adds a source |
| Settings | OK or Right into a section, Left or Back out, OK changes a setting |
| Live player | Up/Down zap, OK banner, Left channel list, Right mini guide, Replay last channel, Play pause, \* audio, subtitles, sleep timer, stream info, favorite, Back returns |
| Movie and episode player | the Roku's own seek (Rewind, Fast forward, Left, Right), OK or Play pause, \* tracks, sleep timer, mark watched, start over, Back saves where you are |

## Adding a source

- **From your phone** (recommended): on the TV choose Add from phone. The TV shows an address and
  a QR code; open it on a phone on the same Wi-Fi network, fill in the form and send it. The TV
  checks the source, loads it and shows the progress on both screens.
- **With the remote**: pick the type and type each field on the Roku keyboard. A whole
  `get.php` or `player_api.php` link pasted into the server field fills the server, user name
  and password. **Test and save** loads the source and says what to fix when it fails.
- **Try the demo**: a built-in source with a few live channels, movies and a series made of
  public test streams, so every screen can be tried without an IPTV account.

Up to 8 sources can be saved.

A private build can carry sources in `app/import/sources.json` (git-ignored, added on first
start). The file is a list of sources, or `{"sources": [...], "relay": {"url": "http://host:port",
"key": "...", "sourceName": "My panel"}}` (or `"sourceId"`) to send that Xtream source's movies
and episodes through a relay server that remuxes them to HLS, falling back to a 1080p re-encode
when they buffer or lose audio. Live TV starts direct and can retry through the relay after an error or a long stall.
The relay also keeps an index of that source's whole catalog, so Search finds every channel,
movie and series, including categories the Roku hasn't opened yet.
Without `relay`, everything plays direct and Search uses what the Roku has fetched. See
docs/design.md, VOD relay.

## What plays, and what a Roku can't do

Roku plays HLS (`.m3u8`), DASH, MP4 and MKV. Xtream live channels and catch-up are asked for HLS.
Other `.ts` addresses (common in M3U playlists) are tried once; when the Roku can't play one, the
player says so.

Not possible on a Roku, or would need a server: recording, downloads, multi-view (one video
decoder), external players, TMDB artwork and ratings, Sports, the web or phone remote, IPTVnator
backups, watch statistics, and languages other than English. Gzipped XMLTV guides and playlists,
and Stalker portals that need a login and password, are not supported. The sleep timer fades
the picture but can't lower the volume (a channel can't set it).

## Privacy

The channel has no telemetry, analytics or account. It connects to the sources you add (their
playlist, guide and portal addresses, and the streams, logos and posters they list) and, only
when you add the demo source, to the public test streams it plays: Apple's HLS examples
(devstreaming-cdn.apple.com), Mux (test-streams.mux.dev), Unified Streaming
(demo.unified-streaming.com) and Google's sample videos and images (storage.googleapis.com).
A private build with relay settings also connects to that relay, which you run yourself. It
sends the relay that source's address and login (for the streams it converts and for the catalog
it indexes for Search) and your search text.

**Add from phone** opens a small web server on your local network (port 8888 of the TV) only
while that screen is open. It answers only at an address holding a random six-digit code, shuts
down after 10 wrong codes, and makes no outside connections.

Your sources, logins, favorites, history and settings stay in the channel's private storage on the
Roku; catalogs and guide data are kept in its cache, and deleting a source deletes its cache.
Nothing it logs to the debug console contains stream addresses, user names, passwords, tokens or
MAC addresses.

## Build

The **Roku channel** workflow runs the tests and builds the zip on every push that touches
`roku/`, and uploads it as the `tsrust-iptv-roku` artifact. To build it yourself you need Node.js
24:

```sh
cd roku
npm ci
npm test         # the tests in the BrightScript interpreter, no Roku needed
npm run build    # checks every file with bsc and writes out/tsrust-iptv-roku.zip
```

`npm test -- store` runs only the test files whose name holds "store". `python
scripts/make-images.py` (needs Pillow) redraws the menu glyphs, focus shapes and spinner in
`app/images`; the other `scripts/make-*` files redraw each area's artwork.

## Install on a Roku (sideload)

1. **Turn on developer mode.** With the Roku remote, press **Home** three times, **Up** twice, then
   **Right, Left, Right, Left, Right**. The Developer Settings screen shows the Roku's address
   (such as `http://192.168.1.60`). Choose **Enable installer and restart**, read and accept the
   developer agreement, and set a web server password. The Roku restarts.
2. **Upload the zip.** On a computer on the same network, open the address from step 1 in a
   browser and sign in as `rokudev` with that password. Choose **Upload**, pick
   `tsrust-iptv-roku.zip`, then **Install with zip** (**Replace with zip** for an update).
3. The channel starts right away and stays on the Home screen as the developer channel. A Roku
   holds one developer channel at a time; it survives restarts.

## How it fits together

- `app/components/MainScene.*`: the router (screen stack, menu, key hints, player and dialog
  layers, toasts), start-up, and background refresh of stale sources.
- `app/components/tasks/CatalogTask.*`: the one worker that talks to providers, one request at a
  time (IPTV panels count every open request against the account's connection limit).
  `EpgTask.*` does the same for guide data and asks providers only through the catalog worker.
- `app/components/screens/`: one component per screen, all built on `BaseScreen`, plus the
  player (`PlayerView`).
- `app/components/widgets/`: the shared pieces (menu, buttons, dialogs, list items, spinner).
- `app/components/lib/`: plain BrightScript logic (providers, parsers, guide, search, storage,
  parental controls), tested in the interpreter by `tests/*.test.brs`.
