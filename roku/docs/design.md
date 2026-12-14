# Tsrust IPTV for Roku: standalone design

Status: approved direction (2026-12-13); foundation in place (screen interface, workers, widgets,
stubs). This file is the contract every contributor builds against.
When code and this file disagree, fix one of them in the same change.

## Goal

A sideloaded Roku channel that does what the Tsrust IPTV desktop app does, as far as a Roku can,
with no server: it loads M3U playlists, Xtream Codes accounts and Stalker portals itself, and
everything is driven by the Roku remote. Success means a person with only the remote can add a
source, find a channel in seconds, zap, read the guide, and watch movies and series with resume,
and nothing ever feels stuck (every wait shows progress, every error says what to do).

The desktop app (`src/`, `crates/iptv-core/`) is the reference for behaviour and provider
protocols. Port its logic; don't invent new protocol behaviour.

## Scope

In:

- Sources: M3U by URL (with optional XMLTV guide URL), Xtream (server, user, password), Stalker
  (portal URL, MAC). Add, edit, delete, refresh. Entry by on-screen keyboard, or from a phone on
  the same network ("Add from phone": a small web form the Roku serves while that screen is open).
- Home: hero plus rails (Continue watching, Favorite channels, Recently watched channels, My List,
  Recently added movies, Recently added series).
- Live TV: groups column (Favorites and Recently watched first), channel list with number, logo,
  now-playing title and progress, preview player, full-screen player with zapping.
- TV guide: EPG grid with now line, day/time navigation, catch-up for archived channels.
- Movies and Series (Xtream, Stalker, and M3U VOD with episodes grouped into series/seasons):
  category list, poster grid, detail page, resume, mark watched, Up next.
- Search across channels, movies and series of every source (voice input comes free with the
  Roku keyboard).
- Library: Favorites, My List, Continue watching, Recently watched.
- Player: banner with now/next, channel-list overlay, mini guide, last channel, audio and
  subtitle tracks, sleep timer, stream info, aspect handling, favorites from the player.
- Parental controls: PIN, lock groups/channels/titles, auto-lock adult groups, Hide or Ask mode.
- Settings: playback, start screen, time format, quality filter, accent colour, parental, data.

Out (a Roku can't, or it needs a server): recording, downloads, multi-view (one video decoder),
external players, TMDB, Sports/ESPN, the web/phone remote, IPTVnator backups, watch stats,
19 languages (English only for now; keep user-facing strings in `lib/Strings.brs` so translation
can come later). MPEG-TS over plain HTTP is not a Roku stream format; see Playback.

## Platform rules (apply everywhere)

- Plain BrightScript (`.brs`) and SceneGraph XML. No BrighterScript-only syntax, so the logic
  runs in the `@rokucommunity/brs` interpreter for tests. `bsc` must report zero diagnostics.
- FHD only (`ui_resolutions=fhd`), 1920x1080. Title-safe margins: 96 px left/right, 54 px top/bottom.
- Never block the render thread on I/O. Network, file parsing and anything over ~20 ms runs in a
  Task. `roUrlTransfer` only in Tasks.
- Registry is 16 KB for the whole channel. Only `Store.brs` touches `roRegistrySection`.
  Large data (catalogs, guide data, search index) lives in `cachefs:` (fall back to `tmp:` when
  `cachefs:` is unavailable); treat it as a cache that can vanish and rebuild it by syncing.
- Never log stream URLs, credentials, tokens or MAC addresses (`print` included). Log ids and
  counts only.
- Provider connection budget: panels count open requests against the account's connection
  limit. All provider API traffic goes through the one Catalog worker, one request at a time;
  guide downloads go through the one Epg worker; the player holds at most one stream. Previews
  stop before full-screen playback starts and vice versa, so a source never sees two streams
  from us. No speculative stream requests.
- Function names in `components/lib/*.brs` carry their file's prefix (table below), because a
  component's scripts share one namespace.

## Remote control model

Keys: `up down left right OK back play rev fwd replay options` (`*`). No number keys.

- Focus is always visible: accent ring or accent fill, never colour alone without a shape change.
- `left` from the leftmost column of any top-level screen opens the nav rail; `right` or `back`
  closes it. `back` on a top-level screen (not Home) goes to Home; `back` on Home asks
  "Exit Tsrust IPTV?".
- Pushed screens (detail pages, editors) pop on `back` and restore the previous screen's focus.
- `options` (`*`) opens a context menu for the focused thing everywhere (favorite, My List,
  hide, lock, refresh, mark watched...). Every screen shows a one-line key hint footer.
- Lists and grids: `rev`/`fwd` jump a page.
- Live player: `up`/`down` zap (wrap within the current group), `OK` banner, `left` channel list
  overlay, `right` mini guide for the current channel, `replay` last channel, `options` player
  menu, `back` returns to where you came from (list keeps the playing channel focused).
- VOD player: native trick play (`rev`/`fwd`/`left`/`right` seek), `OK` pause/play,
  `options` menu (tracks, mark watched), `back` saves the position and returns.

## Look

Colours from the desktop tokens (`src/styles/tokens.css`), as `0xRRGGBBFF` in `lib/Theme.brs`:
bg `#0C1320`, surface `#121A29`, surface2 `#182131`, surface3 `#202A3C`, selected `#233047`,
edge `#252F40`, fg `#E3E7EE`, fgMuted `#A9B3C5`, fgSubtle `#8F9AB0`, accent `#F5B544` (user can pick
one of seven accents in Settings), accentFg `#1B1204`, danger `#FF7A7A`, success `#4FD49B`,
live `#D92D3A`, scrim `#040810B8`. System fonts (`font:SmallSystemFont` etc. with explicit sizes):
caption 22, body 26, title 32, headline 42, display 60. Focus animation 120-160 ms. Posters 2:3,
channel logos on a light plate (`#EEF1F5`) because many logos are dark-on-transparent.

## Layout

```
roku/
  app/
    manifest
    source/main.brs
    images/                         icons, splash, nav glyphs, placeholders
    components/
      MainScene.xml/.brs            router, nav rail, layers, global state wiring  (foundation)
      widgets/                      NavRail, KeyHints, Toast, ContextMenu, Spinner, ProgressBar,
                                    LogoPlate, PosterItem, ChannelRow, ConfirmDialog, KeyboardDialog,
                                    PinDialog, EmptyState, ActionButton             (foundation)
      screens/BaseScreen.xml        the screen interface fields                    (foundation)
      tasks/CatalogTask.xml/.brs    the provider worker (queue, dispatch)          (foundation)
      tasks/EpgTask.xml/.brs        guide worker (shell: foundation, ops: epg)     (epg)
      tasks/PhoneAddTask.xml/.brs   phone web server                               (sources)
      screens/HomeScreen.*          (home)
      screens/LiveScreen.*          (live)
      screens/PlayerView.*          full-screen player, live + VOD                 (live)
      screens/GuideScreen.*         (guide)
      screens/VodBrowseScreen.*     movies and series grid (kind param)            (vod)
      screens/MovieDetailScreen.*   (vod)
      screens/SeriesDetailScreen.*  (vod)
      screens/SearchScreen.*        (home)
      screens/LibraryScreen.*       (home)
      screens/SourcesScreen.*, SourceEditorScreen.*, PhoneAddScreen.*, WelcomeScreen.*  (sources)
      screens/SettingsScreen.*      (settings)
      home/                         HomeRail, HomeCard (rails of cards), HomeTask (resolves Store
                                    refs from the cache), HomeCommon.brs (open, PIN, menus)  (home)
      lib/                          pure logic, unit-tested in the interpreter
  tests/*.test.brs, tests/fixtures/, tests/support/assert.brs
  scripts/run-tests.mjs, scripts/make-images.py (nav glyphs, focus 9-patches, spinner),
  scripts/make-home-images.mjs (images/home/: the hero's fades)
  docs/design.md                    this file
```

### lib files and prefixes

| File | Prefix | Owner | What |
| --- | --- | --- | --- |
| Util.brs | `u_` | foundation | strings, URL encode, extensions, time/format, JSON file read/write, ids |
| Theme.brs | `th_` | foundation | colours, fonts, sizes, accents |
| Strings.brs | `str_` | foundation (all add) | user-facing text |
| Store.brs | `st_` | foundation | registry: sources, settings, favorites, history, positions, My List, watched, locks, hidden |
| Cache.brs | `cache_` | foundation | cachefs paths and read/write for catalogs |
| Model.brs | `mdl_` | foundation | refs, item normalisation helpers, quality detection |
| Nav.brs | `nav_` | foundation | screen stack helpers usable from screens |
| CatalogClient.brs | `cat_` | foundation | `cat_send`, `cat_cancel`: talk to a worker task |
| EpgClient.brs | `epg_send`, `epg_cancel` | foundation | the guide worker's client (needs CatalogClient.brs) |
| Http.brs | `http_` | foundation | blocking HTTP for worker tasks: `http_get`, `http_getJson`, `http_download` |
| Demo.brs | `demo_` | foundation | the `demo` source type: fixture catalog, public test streams |
| Xtream.brs | `xt_` | providers | Xtream API client and normalisation |
| Stalker.brs | `stk_` | providers | Stalker portal client |
| M3u.brs | `m3u_` | m3u | chunked M3U parser, VOD/series detection |
| Xmltv.brs | `xmltv_` | epg | chunked XMLTV parser |
| Epg.brs | `epg_` | epg | guide window maths, now/next, catch-up eligibility |
| Parental.brs | `par_` | settings | lock decisions, adult detection |
| Search.brs | `srch_` | home | index build and matching, recent.json |
| Home.brs, HomeData.brs, HomeLayout.brs | `home_` | home | Home/Search/Library cards and actions; Store refs resolved from the cache (HomeTask); rail scrolling |
| Qr.brs | `qr_` | sources | QR encoder |

## Data model

All items are associative arrays. Ids are strings. A ref is `sourceId + "|" + kind + "|" + id`
with kind `live`, `movie`, `series`, `episode` (helpers `mdl_ref`, `mdl_parseRef`).

- Source: `{ id, type: "m3u"|"xtream"|"stalker", name, url, epgUrl, server, username, password,
  portal, mac, userAgent, lastSync (unix s), counts: {live, movie, series} }`
- Group: `{ id, name, count, kind }`
- Channel: `{ id, name, num, logo, groupId, epgId, archive (bool), archiveDays, url?, ext?,
  headers?: {userAgent, referrer} , quality: "sd"|"hd"|"fhd"|"uhd"|"" }`
- Movie: `{ id, name, poster, groupId, year, rating, added, ext, url? }`
- Series: `{ id, name, poster, groupId, year, rating, added }`
- SeriesInfo: `{ plot, cast, genre, backdrop, year, rating, seasons: [{ num, name,
  episodes: [{ id, num, title, plot, still, duration (s), ext, url? }] }] }`
- MovieInfo: `{ plot, cast, director, genre, backdrop, duration (s), rating, year }`
- Programme: `{ start, stop (unix s, UTC), title, desc }`

### Cache layout (`Cache.brs`)

`cachefs:/tsr/{sourceId}/` holds `meta.json` (sync time, counts), `{kind}-groups.json`
(array of Group), `{kind}-g-{n}.json` (array of items for the group at index n; files named by
index, not by group id), `search.txt` (one line per item: `kind\tid\tgroupIndex\tname`),
`recent.json` (the 40 newest movies and series by `added`, `{movie, series: [{groupIndex,
item}]}`, written with search.txt for Home's Recently added),
`info-series-{id}.json`, `info-movie-{id}.json` (info caches; ids pass through `u_safeName`, and
the prefix keeps them apart from group files), `epg/` (guide data, owned by epg). The root is
`cachefs:/tsr` or `tmp:/tsr`. A sync writes into `{root}/{sourceId}~new/` (`cache_beginSync`,
`cache_putGroups`, `cache_putItems`) and `cache_commit` swaps it in, so readers never see half a
catalog; info caches and `epg/` survive a re-sync.

## Catalog worker contract

One long-lived `CatalogTask` started by MainScene and stored at `m.global.catalog`. It runs a
message-port loop and processes requests one at a time in arrival order (that is the connection
budget). Screens call `cat_send(op, args, observerNode, callbackName)` from `lib/CatalogClient.brs`
(foundation), which assigns `reqId` and routes the matching response back to the callback as
`callback(res)`; `res = { reqId, ok, op, data, error: {code, message} }`.

Ops (args in braces). Read ops answer from cache and only go to the network when the cache is
missing:

| op | args | data |
| --- | --- | --- |
| `sync` | `{sourceId, force}` | `{counts}`; progress via `m.global.syncProgress = {sourceId, stage, done, total}` |
| `groups` | `{sourceId, kind}` | `[Group]` with `index` |
| `items` | `{sourceId, kind, groupIndex}` | `[item]` |
| `movieInfo` | `{sourceId, id}` | MovieInfo |
| `seriesInfo` | `{sourceId, id}` | SeriesInfo |
| `streamUrl` | `{sourceId, kind, item, start?, duration?}` | `{url, format, headers}` (`start`/`duration` = catch-up) |
| `account` | `{sourceId}` | `{status, expires, maxConnections, activeConnections}` or `{}` |
| `search` | `{query, limit}` | `[{ref, kind, name, sourceId, groupIndex, group, item}]` across all sources, best first, at most `limit` per kind |
| `shortEpg` | `{sourceId, channel}` | `[Programme]` (provider now/next, Xtream/Stalker) |

Dispatch: `CatalogTask.brs` calls `xt_<op>`, `stk_<op>`, `m3u_<op>` by `source.type`. Each
provider file implements `<prefix>_sync(source, progress)`, `_movieInfo`, `_seriesInfo`,
`_streamUrl`, `_account`, `_shortEpg` with that signature shape, returns
`{ok, data}` or `{ok:false, error}`, and writes catalogs only through `Cache.brs`. A `demo`
source type (foundation) returns fixture data so every screen works without a provider.

Error codes: `network`, `auth`, `expired`, `notFound`, `format`, `unsupported`, `parse`,
`storage`, `limit` (the account's connection limit), `gzip` (gzipped XMLTV), `unknown`.
`str_errorText(code)` turns them into what-to-do sentences.

Provider calls take these arguments after `source`: `_sync(source, progress)`,
`_movieInfo(source, id)`, `_seriesInfo(source, id)`, `_streamUrl(source, args)` with args
`{kind, item, start?, duration?}`, `_account(source)`, `_shortEpg(source, channel)`. `progress` is
an object with `progress.report(stage, done, total)` (stage `connect`, `live`, `movie`,
`series`); call it at least every few hundred items. Inside that call the worker publishes
`m.global.syncProgress` and answers queued requests that need no network (cached groups, items
and info, search, and `streamUrl` for every source type but Stalker), so a long sync never
freezes browsing. Because of that, `xt_streamUrl` and `m3u_streamUrl` must build the URL without
a request. The worker caches `movieInfo`/`seriesInfo` results itself; after a successful sync it
calls `srch_writeIndex(source)` and stores `{lastSync, counts}` on the source. HTTP goes through
`Http.brs` only.

## Screen interface

Every screen extends `BaseScreen` (a Group) and is created by MainScene from its component name.

- Interface functions, declared in each screen's own `<interface>`:
  - `onShow(params)`: the screen came to the top. On the first show `params` are the push or
    navigate params (`{}` when none). When a screen above it closed, or the player stopped,
    `params = {returning: true, result}` (plus `from: "player"` and `result = {item, index}`
    from PlayerView). Set initial focus only when `params.returning` is not true: MainScene
    restores the remembered focus after `onShow` returns.
  - `onHide()`: something covers the screen (a pushed screen, the player) or it is being removed.
    Stop previews, timers and pending work here (`cat_cancel`).
- Fields MainScene observes on the top screen (the `nav_` helpers set them):

  | field | set by | effect |
  | --- | --- | --- |
  | `pushScreen` `{name, params}` | `nav_push(name, params)` | opens `name` over this screen |
  | `replaceScreen` `{name, params}` | `nav_replace(name, params)` | swaps this screen for `name` |
  | `navigate` `{id, params}` | `nav_go(railId, params)` | clears the stack, opens a top-level screen |
  | `result` + `close` | `nav_close(result)` | pops this screen; the one below gets `result` |
  | `hints` `[{key, label}]` | the screen (`nav_hint`) | the key hint footer while it is on top |

- Focus: when MainScene focuses the screen root (`setFocus(true)` on the screen), the screen moves
  focus to its default child (observe `focusedChild` on `m.top`). Covering a screen remembers its
  focused node (`nav_findFocused`); returning restores it.
- Keys: a screen handles the keys it uses and returns `false` for the rest. Unhandled keys reach
  MainScene: `left` on a top-level screen opens the nav rail (so let `left` through only from the
  leftmost column), `right`/`back` close the rail, `back` pops a pushed screen, goes Home from
  another top-level screen and asks "Exit Tsrust IPTV?" on Home or WelcomeScreen. `options` is the
  screen's job: build a `ContextMenu` and show it with `nav_showDialog`.
- Layout: top-level screens (rail ids `home live guide movies series search library sources
  settings`) draw from `th_layout().contentX` (208) to `contentRight` (1824), right of the
  collapsed rail; pushed screens and WelcomeScreen have no rail and start at `safeX` (96). Content
  ends above `hintsY` (1000), where the footer sits.
- Callbacks: `cat_send(op, args, m.top, "onX")` calls `m.top.callFunc("onX", res)`, so `onX` must
  be a `<function>` in the screen's interface taking one argument.
- Dialogs: `nav_showDialog(node)` with a `ContextMenu` or `ConfirmDialog` (dialog layer; they set
  `close`) or a `KeyboardDialog` or `PinDialog` (the Scene's dialog). Observe their output fields
  (`chosen`, `confirmed`, `submitted`, `canceled`); MainScene removes them and restores focus.
- Playback: `nav_play(request)` (see Playback). MainScene calls the top screen's `onHide()` first,
  so previews stop before full-screen playback starts.
- Toasts: `nav_toast(text, kind)` with kind `info`, `success` or `error`; works from tasks too.

### Global fields (`m.global`, added by MainScene)

| field | type | meaning |
| --- | --- | --- |
| `catalog` | node | the CatalogTask (use `cat_send`) |
| `epg` | node | the EpgTask (use `epg_send`) |
| `syncProgress` | assoc | `{sourceId, stage, done, total, active}` while a catalog sync runs |
| `epgProgress` | assoc | the same for a guide ingest |
| `sourcesChanged` | integer | bumped when a source is added, edited, deleted or synced: reload lists |
| `storeChanged` | assoc | `{section, stamp}` after any Store write: redraw marks (favorites...) |
| `accent` | string | the accent id; widgets observe it and redraw (`th_colors()` applies it) |
| `toast` | assoc | `{text, kind}`; MainScene shows it (`nav_toast`) |

### Widgets (`components/widgets/`)

`ActionButton` (text, icon; `selected`), `NavRail`, `KeyHints`, `Toast`, `ContextMenu` (title,
items `[{id, label}]`, context; `chosen`, `close`), `ConfirmDialog` (title, message, confirmLabel,
cancelLabel, danger, context; `confirmed`, `close`), `KeyboardDialog` (extends
StandardKeyboardDialog: title, message, text, secure, context; `submitted`, `canceled`),
`PinDialog` (extends StandardPinPadDialog: title, message, pinLength, context; `submitted`,
`canceled`), `Spinner` (active, size, text, width), `ProgressBar` (progress, width, height,
color, trackColor), `LogoPlate` (uri, name, width, height), `EmptyState` (icon, title, message,
actionLabel, width; `action`), and the item components `PosterItem` (ContentNode title,
HDPosterUrl, optional progress, watched) and `ChannelRow` (ContentNode title, HDPosterUrl,
description = now playing, optional num, nowProgress, fav, quality, locked, playing). Each XML
file documents its fields. Glyphs: `th_icon(name)` for `images/icons/{name}.png` (48 px, white,
tint with `blendColor`); focus shapes `th_image("fill" | "ring" | "pill")` are 9-patches.

## Guide (EpgTask)

Separate worker, `m.global.epg`, same request pattern (`epg_send`). Ops: `range {sourceId,
channels, from, to}` → `{channelId: [Programme]}`, `nowNext {sourceId, channels}`, `ingest
{sourceId, force}`. Sources of guide data: XMLTV (`epgUrl`, M3U `url-tvg`/`x-tvg-url`, Xtream
`xmltv.php` only if the user turns it on), else per-channel provider listings (Xtream
`get_simple_data_table`, Stalker `get_simple_data_table`), fetched lazily for visible rows and
cached for 6 hours. XMLTV is parsed in chunks, keeps only channels present in the source, only
`now - 1 day .. now + 3 days`, and writes per-channel files. Gzipped XMLTV is not supported;
say so in the error.

## Playback

`PlayerView` takes `play(request)` via `callFunc` with `{mode: "live"|"vod"|"catchup",
sourceId, item, list (for zapping), index, startPosition, title, subtitle}`. It asks the catalog
for `streamUrl`, sets `content.streamFormat` from the URL (`hls` for `.m3u8` or no extension,
`dash`, `mp4`, `mkv`), passes provider headers as `HttpHeaders`, enables
`ca-bundle.crt` for https. Xtream live and catch-up ask for `.m3u8`. Any other `.ts` URL is tried
once with `streamFormat="ts"`; if the Video node errors, the player shows "This channel's stream
type doesn't play on Roku" (the device check confirms which formats work).
Home, Search and Library also put `kind` (`live`, `movie`, `episode`) in the request, and for
an episode `series` (the Series item) and `seriesId`; they read a resume entry's `s` (series ref)
and `e` ("S1 E2") to show and resume episodes, so the player should save those with the position.
VOD: report position every 10 s and on exit to `st_setPosition`; mark watched past 92%; for
episodes show an Up next card 20 s before the end with a 10 s countdown (Settings can turn it off).

## Store (registry) budget

Each section is its own registry section holding one key, `v`. Lists are entries
`{r: ref, n: name (<= 40 chars), t: unix s, ...short extra keys}`, oldest first; `watched` is
stored as compact text. A full list drops its oldest entry, except `locks`, which refuses (a lock
never disappears silently), and `sources`, which refuses a ninth. Past the 14 KB budget, entries
drop oldest-first from history, positions, watched, mylist, hidden, favorites, in that order.
Setters flush, except `st_setPosition` (the player calls `st_flush()` when playback ends). Every
write sets `m.global.storeChanged`, which also tells other components to reload their cached
copy. Settings defaults live in `st_defaultSettings()`; areas add their keys there. Device check:
older firmware refused `roRegistrySection` on the render thread; Store then reads empty and prints
one warning instead of crashing.

Sections and caps, total kept under 14 KB with oldest-first eviction, refs only plus short
display names (images come from the cache): sources (8), settings, favorites (150 refs),
history (live, 20), positions (60), My List (100), watched (400 refs, compact), locks (100),
hidden (200). `st_usage()` reports bytes per section; tests cover the caps.

## Testing

- `npm test`: every `tests/*.test.brs` runs in the interpreter with the libs it names on its first
  line (`' @libs: Util.brs Model.brs`, paths relative to `app/components/lib`, so
  `../tasks/CatalogTask.brs` works too), after `tests/support/assert.brs` (`newTest`, `eq`,
  `eqJson`, `ok`, `isInvalid`, `finish`). `npm test -- store` runs the files whose name holds
  "store". Fixtures live in `tests/fixtures/`.
- Interpreter limits (`@rokucommunity/brs` 0.47): no `roRegistrySection` (Store tests set
  `m.stFakeRegistry = {}`), no `roUrlTransfer`, no `cachefs:` (Cache falls back to `tmp:`),
  `ReadAsciiFile` throws on a missing file (use `u_readText`/`u_readJson`), `observeField` needs a
  component (`m.top`), and an associative array's `Lookup("next")`, `"count"` and other method
  names return the method, so check the type of what `Lookup` returns. bsc also refuses `pos`,
  `box`, `tab` and other builtin names as variables.
- `npm run build`: `bsc` with zero diagnostics, writes `out/tsrust-iptv-roku.zip`.
- Device checks (when a dev-mode Roku is reachable): sideload, then drive with ECP
  (`POST http://<roku>:8060/keypress/<Key>`) and take screenshots via the dev web server.
