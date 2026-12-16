# Tsrust IPTV for Roku: standalone design

Status: approved direction (2026-12-13); every area is built and merged (2026-12-14): sources,
providers, M3U, guide, Live TV and player, movies and series, Home/Search/Library, settings and
parental controls. Nothing has run on a real Roku yet (see Testing, device checks). This file is
the contract every contributor builds against.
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
19 languages (English only for now). User-facing strings live in string tables, never inline:
`lib/Strings.brs` (`str_t`) for shared text, and one table per area with its own lookup that falls
back to `str_t` (`live_strings` in Live.brs, `vod_table` in VodText.brs, `home_strings` in
Home.brs, `gd_strings` in GuideScreen.brs, `src_strings` in Sources.brs, `set_table` in
Settings.brs, `par_table` in Parental.brs), so translation can gather them later. MPEG-TS over plain HTTP is not a Roku stream format; see Playback.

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
      widgets/GuideRow              the guide grid's pooled row                    (epg)
      widgets/VodPosterItem, VodCategoryItem, VodEpisodeItem                       (vod)
      screens/BaseScreen.xml        the screen interface fields                    (foundation)
      tasks/CatalogTask.xml/.brs    the provider worker (queue, dispatch)          (foundation)
      tasks/EpgTask.xml/.brs        guide worker (shell: foundation, ops: epg)     (epg)
      tasks/PhoneAddTask.xml/.brs   phone web server                               (sources)
      tasks/VodTask.xml/.brs        one per Movies/Series screen: builds the poster grid from the
                                    cache (reads only, no provider traffic)        (vod)
      tasks/SetDataTask.xml/.brs    Settings file work (clear the cache)           (settings)
      screens/HomeScreen.*          (home)
      screens/LiveScreen.*          (live)
      screens/live/                 LiveChannelItem, LiveGroupItem, LiveOverlayItem, LiveGuideItem
                                    (list items of Live TV and the player overlays)  (live)
      screens/PlayerView.*          full-screen player, live + VOD                 (live)
      screens/GuideScreen.*         (guide)
      screens/VodBrowseScreen.*     movies and series grid (kind param)            (vod)
      screens/MovieDetailScreen.*   (vod)
      screens/SeriesDetailScreen.*  (vod)
      screens/SearchScreen.*        (home)
      screens/LibraryScreen.*       (home)
      screens/SourcesScreen.*, SourceEditorScreen.*, PhoneAddScreen.*, WelcomeScreen.*  (sources)
      screens/SourceChoiceCard, SourceFieldRow, SourceListRow   their items        (sources)
      screens/SettingsScreen.*      (settings)
      screens/settings/             SetRowItem, SetChoiceDialog                    (settings)
      home/                         HomeRail, HomeCard (rails of cards), HomeTask (resolves Store
                                    refs from the cache), HomeCommon.brs (open, PIN, menus)  (home)
      lib/                          pure logic, unit-tested in the interpreter
    images/home/, images/vod/, images/settings/, images/welcome-brand.png   area artwork
  tests/*.test.brs, tests/fixtures/ (qr.json, m3u/, xtream/, stalker/...), tests/support/assert.brs
  scripts/run-tests.mjs, scripts/make-images.py (nav glyphs, focus 9-patches, spinner),
  scripts/make-home-images.mjs, make-vod-images.py, make-settings-images.py (area artwork),
  scripts/make-qr-fixtures.py (tests/fixtures/qr.json from qrcodegen)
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
| Relay.brs | `rly_` | playback | VOD relay settings, its addresses and its answers (pure; see VOD relay) |
| Demo.brs | `demo_` | foundation | the `demo` source type: fixture catalog, public test streams |
| Xtream.brs | `xt_` | providers | Xtream API client and normalisation |
| Stalker.brs | `stk_` | providers | Stalker portal client |
| M3u.brs | `m3u_` | m3u | chunked M3U parser, VOD/series detection |
| Xmltv.brs | `xmltv_` | epg | chunked XMLTV parser (needs Util, Model) |
| Epg.brs | `epg_` | epg | guide data and maths: ingest, listings, window, now/next, catch-up, tvg-shift (needs Util, Model, Cache, Http, Xmltv; a component that includes it for the pure helpers includes all of them) |
| Live.brs | `live_` | live | Live TV and player logic and text |
| VodLogic.brs, VodText.brs, VodUi.brs | `vod_` | vod | movies/series sorting, filters, resume, Up next, play requests; text; shared drawing |
| Parental.brs | `par_` | settings | lock decisions, adult detection (needs Util, Model, Store) |
| Settings.brs | `set_` | settings | Settings screen rows, choices and text |
| Search.brs | `srch_` | home | index build and matching, recent.json |
| Home.brs, HomeData.brs, HomeLayout.brs | `home_` | home | Home/Search/Library cards and actions; Store refs resolved from the cache (HomeTask); rail scrolling |
| Qr.brs | `qr_` | sources | QR encoder (byte mode, level M, versions 1-10) |
| Sources.brs, SourcesWeb.brs | `src_` | sources | source validation and text; the phone form's HTTP parsing and pages |

## Data model

All items are associative arrays. Ids are strings. A ref is `sourceId + "|" + kind + "|" + id`
with kind `live`, `movie`, `series`, `episode` (helpers `mdl_ref`, `mdl_parseRef`).

- Source: `{ id, type: "m3u"|"xtream"|"stalker"|"demo", name, url, epgUrl, epgAuto, server,
  username, password, portal, mac, userAgent, lastSync (unix s), counts: {live, movie, series} }`.
  `epgUrl` may hold several addresses separated by commas. `epgAuto` is `m3u_hash8` of the guide
  address an M3U playlist supplied: a later playlist may replace it, an address the user typed
  (whose hash no longer matches) is never overwritten. Editors keep it as it is.
- Group: `{ id, name, count, kind }`
- Channel: `{ id, name, num, logo, groupId, epgId, archive (bool), archiveDays, archiveHours?,
  url?, ext?, headers?: {userAgent, referrer, origin}, quality: "sd"|"hd"|"fhd"|"uhd"|"" }`
  (`archiveHours`: the exact window when the provider gives hours, Stalker; catch-up checks use
  `mdl_archiveSecs`, `archiveDays` is for display)
- Movie: `{ id, name, poster, groupId, year, rating, added, ext, url? }`
- Series: `{ id, name, poster, groupId, year, rating, added }`
- SeriesInfo: `{ plot, cast, genre, backdrop, year, rating, seasons: [{ num, name,
  episodes: [{ id, num, title, plot, still, duration (s), ext, url? }] }] }`
- MovieInfo: `{ plot, cast, director, genre, backdrop, duration (s), rating, year }` (Xtream adds
  `ext` and `poster`: a movie item without `ext` takes `info.ext` before it is played)
- Programme: `{ start, stop (unix s, UTC), title, desc }`

Provider keys. Items carry extra keys that screens pass back to `streamUrl` unchanged (pass the
whole item):

- Stalker: Channel `cmd`, `direct`, `radio`; Movie `cmd`, `hasFiles`; Episode `cmd`, `series`,
  `mediaId`, `hasFiles`. Ids `vod:{id}` are Stalker movies listed as series; `radio:{id}` are
  radio stations (in a "Radio" live group, `radio: true`).
- Xtream: Episode `ext`.
- M3U: Channel `catchup {type, source}`, `radio`, `tvgShift` (hours, e.g. "+1": the guide moves
  the channel's programmes by it), `fmt` (`dash`|`hls` from `#KODIPROP`), `headers`; Movie
  `headers`, `fmt`; Episode `url`, `headers`; Series `ef` (the n of the `episode-g-{n}.json` file
  holding its seasons). M3U series ids are the group id (8 hex) plus 8 hex.

### Cache layout (`Cache.brs`)

`cachefs:/tsr/{sourceId}/` holds `meta.json` (sync time, counts, `seriesIndexed` language), `{kind}-groups.json`
(array of Group), `{kind}-g-{n}.json` (array of items for the group at index n; files named by
index, not by group id), `search.txt` (one line per item: `kind\tid\tgroupIndex\tname`),
`recent.json` (the 40 newest movies and series by `added`, `{movie, series: [{groupIndex,
item}]}`, written with search.txt for Home's Recently added), `episode-g-{n}.json` (M3U only:
`[{id, seasons}]` of the series whose `ef` is n),
`info-series-{id}.json`, `info-movie-{id}.json` (info caches; ids pass through `u_safeName`, and
the prefix keeps them apart from group files), `epg/` (guide data, owned by epg: `index.json`
naming the current generation, `{generation}/{xmltvId}.txt` per channel, `p-{channelId}.json`
provider listings), and provider side files: `xt-meta.json` (Xtream server clock offset and
output formats), `stk-session.json` (Stalker endpoint, token, random), `stk-movie-{n}.txt` /
`stk-series-{n}.txt` and their `.part` staging copies (Stalker detail shards). The root is
`cachefs:/tsr` or `tmp:/tsr`. A sync writes into `{root}/{sourceId}~new/` (`cache_beginSync`,
`cache_putGroups`, `cache_putItems`, `cache_keepKind` to carry a kind over unchanged) and
`cache_commit` swaps it in, so readers never see half a catalog. The catalog files (meta,
search.txt, recent.json, groups, `{kind}-g-*`, `episode-g-*`) are replaced; info caches, `epg/`
and provider side files survive a re-sync; `cache_clearSource` removes everything.

## Catalog worker contract

One long-lived `CatalogTask` started by MainScene and stored at `m.global.catalog`. It runs a
message-port loop and processes requests one at a time in arrival order (that is the connection
budget). Screens call `cat_send(op, args, observerNode, callbackName)` from `lib/CatalogClient.brs`
(foundation), which assigns `reqId` and routes the matching response back to the callback as
`callback(res)`; `res = { reqId, ok, op, data, error: {code, message} }`. Each request carries its
own reply node (`reply`) that only its caller observes, and workers answer there (`u_deliver`),
so a large answer is copied to the component that asked and nowhere else; requests without one
(`cat_post`) answer on the worker's `response` field, which nothing observes.

Ops (args in braces). Read ops answer from cache and only go to the network when the cache is
missing:

| op | args | data |
| --- | --- | --- |
| `sync` | `{sourceId, force}` | `{counts}`; progress via `m.global.syncProgress = {sourceId, stage, done, total}` |
| `groups` | `{sourceId, kind}` | `[Group]` with `index` |
| `items` | `{sourceId, kind, groupIndex, ensureCached?}` | `[item]` or `[]` with `ensureCached` once the file is ready for VodTask |
| `itemsByRef` | `{sourceId, kind, ids}` | `[{ref, kind, sourceId, groupIndex, group, item}]` in the order of `ids`, found through search.txt (for refs saved without a group hint) |
| `liveList` | open `{sourceId, open: true, groupIndex, groupName, quality, from, count, findId?}` (Favorites / Recently watched: `groupIndex: -1, refs: [{id, g?}]`); page `{sourceId, key, from, count}`; drop `{sourceId, key, drop}` | `{key, total, from, items, at}`: Live TV's channel list kept in the worker (parental Hide and the quality filter applied there, refs resolved with `groupIndex`/`groupName`) and handed out a page at a time; `at` is `findId`'s index; error `stale` when `key` is not the kept list |
| `movieInfo` | `{sourceId, id}` | MovieInfo |
| `seriesInfo` | `{sourceId, id}` | SeriesInfo |
| `streamUrl` | `{sourceId, kind, item, start?, duration?}` | `{url, format, headers}` (`start`/`duration` = catch-up) |
| `account` | `{sourceId}` | `{status, expires, maxConnections, activeConnections}` or `{}` |
| `search` | `{query, limit}` | `[{ref, kind, name, sourceId, groupIndex, group, item}]` across all sources, best first, at most `limit` per kind; parental Hide is applied before the limit. The relay source is searched by the relay (VOD relay); the response carries `building: true` while the relay has no index yet, and the local index answers meanwhile |
| `fetchLater` | `{sourceId, kind, groupId}` | no answer: the worker fetches that on-demand category after 5 s without requests, so a title Search found through the relay can be resolved from the index later (My List, Continue watching) |
| `shortEpg` | `{sourceId, channel}` | `[Programme]`: the channel's provider listing for the guide (Xtream `get_simple_data_table` kept to now - 1 day .. now + 3 days, Stalker today's day table, each falling back to the short EPG; `xt_guideListing`, `stk_guideListing`) |
| `relayStream` | `{sourceId, kind (movie, episode), item, ss, mode (copy, compat)}` | `{url, format: "hls", offset, duration, mode, sid}`; GET `<relay>/start` (80 s timeout) |
| `relayLive` | `{sourceId, item}` | Live fallback from one Xtream TS connection to a sliding HLS playlist |
| `relayStop`, `relayPing` | `{sourceId, sid}` (`sid` may be empty for stop) | `{}`; GET `<relay>/stop` or `/ping` (10 s); `notFound` when the relay has no such session |
| `forget` | `{sourceId}` | `{}`: removes a deleted source's cache (refused while the source exists); screens send it with `cat_post` after `st_deleteSource` |

For Xtream sources with on-demand categories, the worker indexes series in the selected
languages before live channels, one group per idle tick. Search watches `seriesRevision`
on the catalog task to refresh missing series matches as batches arrive. A group's optional
`is4k` flag preserves a superscript quality tag for display. Group locks use the original
cleaned name.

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
`{kind, item, start?, duration?}` (catch-up: `start` in unix seconds, `duration` in seconds; each
provider converts, e.g. Xtream timeshift minutes and server-clock stamps), `_account(source)`,
`_shortEpg(source, channel)`. `progress` is an object with `progress.report(stage, done, total)`
(stage `connect`, `live`, `movie`, `series`); call it at least every few hundred items. Pass it
as `opts.progress` to `http_get`/`http_download` and the request reports `connect` about once a
second while it waits, so a long download doesn't block cached reads. A provider that commits
part of a sync early (Stalker's channels before its movies and series) calls
`progress.committed()`, and the worker rebuilds the search index at once. Inside that call the worker publishes
`m.global.syncProgress` and answers queued requests that need no network (cached groups, items
and info, search, and `streamUrl` for every source type but Stalker), so a long sync never
freezes browsing. Because of that, `xt_streamUrl` and `m3u_streamUrl` must build the URL without
a request. The worker caches `movieInfo`/`seriesInfo` results itself (except M3U series info, which is
rebuilt from the source's own files each time so a re-sync's new episodes show); after a
successful sync it calls `srch_writeIndex(source)` and stores `{lastSync, counts}` on the source. HTTP goes through
`Http.brs` only.

## Screen interface

Every screen extends `BaseScreen` (a Group) and is created by MainScene from its component name.

- Interface functions, declared in each screen's own `<interface>`:
  - `onShow(params)`: the screen came to the top. On the first show `params` are the push or
    navigate params (`{}` when none). Params each screen takes: LiveScreen `{sourceId, groupId,
    channelRef, playLast}` (playLast: open Recently watched and play its newest channel);
    VodBrowseScreen `{kind}`; MovieDetailScreen and SeriesDetailScreen `{sourceId, item,
    groupName?, unlocked?}`; SourceEditorScreen `{sourceId}` to edit, `{}` to start at the type
    picker; PhoneAddScreen `{}`; the others `{}`. When a screen above it closed, or the player stopped,
    `params = {returning: true, result}` (plus `from: "player"` and `result = {item, index}`
    from PlayerView). Set initial focus only when `params.returning` is not true: MainScene
    restores the remembered focus after `onShow` returns.
  - `onHide()`: something covers the screen (a pushed screen, the player) or it is being removed.
    Stop previews, timers and pending work here (`cat_cancel`). Observe `m.global` fields with
    `observeFieldScoped` in `onShow` and unobserve them here, so a removed screen stops reacting
    and can be freed.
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
  `close`) or a `KeyboardDialog` or `PinDialog` (the Scene's dialog). MainScene's
  `closeDialogs()` closes them all without a choice: the player calls it before it takes focus on
  its own (an error, the next episode) and MainScene runs it when the player closes, so no menu
  is left on screen without focus. Observe their output fields
  (`chosen`, `confirmed`, `submitted`, `canceled`); MainScene removes them and restores focus.
  Act on a choice straight away: a dialog opened from a dialog's callback inherits its focus
  place and keeps focus, and when a dialog closes MainScene restores focus only if nothing on
  screen took it meanwhile and the remembered node is under the top screen (or the player while
  it plays). So a choice may push a screen, start the player, open a submenu or the PIN dialog,
  or move focus within the screen. (Moving focus from a KeyboardDialog's or PinDialog's
  `submitted` is the one case still worth deferring until after `wasClosed`, as the device's
  handling of focus under the Scene's dialog is unconfirmed.)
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
| `accent` | string | the accent id (`th_colors()` applies it). Widgets paint from `th_colors()` when they draw; only the NavRail, an open SettingsScreen and the accent picker observe it, because the accent changes only there |
| `toast` | assoc | `{text, kind}`; MainScene shows it (`nav_toast`) |
| `parentalUnlocked` | boolean | the parental session unlock (Parental.brs); tasks read it too |
| `relay` | assoc | the VOD relay settings `{url, key, sourceId}`, `{}` when off (VOD relay) |

### Widgets (`components/widgets/`)

`ActionButton` (text, icon; `selected`), `NavRail`, `KeyHints`, `Toast`, `ContextMenu` (title,
items `[{id, label}]`, context; `chosen`, `close`), `ConfirmDialog` (title, message, confirmLabel,
cancelLabel, danger, context; `confirmed`, `close`), `KeyboardDialog` (extends
StandardKeyboardDialog: title, message, text, secure, context; `submitted`, `canceled`),
`PinDialog` (extends StandardPinPadDialog: title, message, pinLength, context; `submitted`,
`canceled`), `GuideRow` (chanW, rowH, channel, cells, rowFocused; owner epg), `Spinner` (active, size, text, width), `ProgressBar` (progress, width, height,
color, trackColor), `LogoPlate` (uri, name, width, height), `EmptyState` (icon, title, message,
actionLabel, width; `action`), and the item components `PosterItem` (ContentNode title,
HDPosterUrl, optional progress, watched) and `ChannelRow` (ContentNode title, HDPosterUrl,
description = now playing, optional num, nowProgress, fav, quality, locked, playing). Each XML
file documents its fields. Areas draw lists with their own item components (Live, VOD, Home,
Settings, Sources); `PosterItem` and `ChannelRow` are currently unused. Glyphs: `th_icon(name)` for `images/icons/{name}.png` (48 px, white,
tint with `blendColor`); focus shapes `th_image("fill" | "ring" | "pill")` are 9-patches.

## Guide (EpgTask)

Separate worker, `m.global.epg`, same request pattern (`epg_send`). Ops: `range {sourceId,
channels, from, to, fetch?, fetchMax?}` → `{channelId: [Programme]}`, `nowNext {sourceId,
channels, fetch?, fetchMax?}` → `{channelId: {now, next}}`, `ingest {sourceId, force}`. `fetch`
(default true) lets the worker ask the provider for channels with no cached listing, at most
`fetchMax` (default 12) per request; with fetch false such a channel is left out of `data`, and a
channel present with `[]` has no guide. Sources of guide data: XMLTV (`epgUrl`, which may list
several comma-separated addresses; M3U `url-tvg`/`x-tvg-url`; Xtream `xmltv.php` only when the
Settings switch `xtreamXmltv` is on), else per-channel provider listings through the Catalog
worker's `shortEpg` op (so the guide never opens a provider connection of its own), fetched
lazily for visible rows and cached for 6 hours (an empty listing for 1 hour, failures not at
all). XMLTV is parsed in chunks, keeps only channels present in the source (tvg-id, else the
normalized display name), only `now - 1 day .. now + 3 days`, writes per-channel files and
refreshes every 12 hours. An M3U channel's `tvgShift` moves its XMLTV programmes. Gzipped XMLTV
is not supported; say so in the error. During an ingest `m.global.epgProgress = {sourceId,
stage, done, total, active, code}` with stage `prepare | download | parse (bytes) | save | done
| error` (`code` = the error code).

## Add from phone (PhoneAddTask)

PhoneAddScreen runs a `PhoneAddTask` only while it is open: an HTTP server on port 8888 of the
TV's network address, every page under a random six-digit code that is part of the address
(`http://IP:8888/123456`), shown as text and a QR code. Interface: out `address`, out `qr`
(`{size, rows}`), out `submitted` (a checked source `{sid, type, name, url, epgUrl, userAgent,
server, username, password, portal, mac, converted}`; never logged), out `error` (`noNetwork`,
`portBusy`, `locked`, `unsupported`), in `status` (`{sid, state: received | syncing | done |
error, text}` for the phone's "Sent" page), in `shutdown` (boolean; `stop` is a reserved word).
After 10 wrong codes the server closes. It makes no outside connections.

## Playback

`PlayerView` takes `play(request)` via `callFunc` with `{mode: "live"|"vod"|"catchup",
sourceId, item, list (for zapping, or the episodes Up next walks), index, startPosition, title,
subtitle}` plus optional `kind` (`live`|`movie`|`episode`, passed to `streamUrl`), `groupName`
and `groupIndex` (locks, history hint), catch-up `start` (unix s), `duration` (s) and
`programme`, and for episodes `seriesRef`, `series` (the Series item) or `seriesId`, and
`season`. `stopPlayback()` stops it (`stop` is a reserved word); the player calls it itself
before it sets `close`, and MainScene calls it again when the player closes. It asks the catalog
for `streamUrl`, sets `content.streamFormat` from the URL (`hls` for `.m3u8` or no extension,
`dash`, `mp4`, `mkv`), passes provider headers as `HttpHeaders`, enables
`ca-bundle.crt` for https. Live TV hands it at most `live_playCap()` (2,000) channels around the
one it plays, so a huge group zaps within those. Xtream live and catch-up ask for `.m3u8`. Any other `.ts` URL is tried
once with `streamFormat="ts"`; if the Video node errors, the player shows "This channel's stream
type doesn't play on Roku" (the device check confirms which formats work).
VOD: report position every 10 s and on exit to `st_setPosition`; mark watched past 92%; for
episodes show an Up next card 20 s before the end with a 10 s countdown (Settings can turn it off).
An episode's position is saved with `{s: series ref, e: "S1 E2"}` (the list item's own
`positionInfo` from the Series page, else built from the request), which Continue watching and
the series Resume button read. Live channels go into Recently watched with their group hint `g`.

### VOD relay

Optional, private installs only. A relay server (`relay/`, outside the channel) remuxes Xtream
movies and episodes the Roku can't play well (MKV with AC-3/DTS audio, odd containers) to HLS.
`pkg:/import/sources.json` may be `{sources: [...], relay: {url, key, sourceId | sourceName}}`
instead of a plain list; `sourceName` resolves to the saved Xtream source of that name.
MainScene sets `m.global.relay` (`rly_config`), `{}` when anything is missing.

For that one source, movies and episodes go through the relay by default: the player sends
`relayStream` (mode `copy`), and on buffering or audio errors retries once with mode `compat`
(re-encoded to 1080p) from the same position. While it plays it sends `relayPing` every ~15 s
(the relay ends idle sessions) and `relayStop` when it stops. Live TV starts direct and can retry through `relayLive` after
a playback error or 18 seconds of buffering. Catch-up, other sources and installs without
settings play direct. Relay calls queue in the catalog worker like
provider requests, so they never overlap; the worker builds the provider URL itself, and the
relay holds the one provider connection. Nothing logs the relay address, key or provider URL.

The server writes MPEG-TS segments, reads up to 90 seconds ahead of real time for VOD, and
clears the session directory on stop. It copies compatible H.264 up to 1080p and HEVC video
with AC3 audio. Dolby Vision Profile 5 requires color conversion even in `copy` mode. The relay
checks the container and samples frame metadata in the same probe. Jellyfin FFmpeg applies
the Dolby Vision metadata on the Intel GPU and encodes 10-bit BT.2020 PQ at source resolution.
For Profile 5 in `compat` mode it converts to BT.709 SDR with H.264 and AAC stereo up to 1080p.
Other titles use Intel Quick Sync in compatibility mode for H.264 up to 1080p with AAC stereo,
including for 4K H.264. Seeks within the buffered window use the local playlist. Other seeks restart at the requested offset. Live fallback copies video
with AAC stereo and retains a sliding window of eight segments.

Search: the relay (`relay/catalog.py`) indexes the relay source's whole catalog, which a large
account's lists (170 MB of JSON) put out of a Roku's reach. The worker sends `/index` when it
starts, so the build (the three full lists, about 30 s) is under way before the first search,
and the `search` op asks `/search` for 150 rows per kind. Each row is a provider list entry cut
to what `xt_item` reads; the worker files it under the first of its categories the catalog lists
and Search may show (the Categories setting, parental Hide), so the rows past a page make up for
the ones left out. The relay rebuilds an index older than 6 hours in the background, but not while
a session plays. Opening a result sends `fetchLater` for its category.

Relay API: `GET /start?key&u&ss&mode` -> `{playlist: "/s/<sid>/index.m3u8", offset, duration,
mode, sid, audio}`; `GET /stop?key&sid` and `GET /ping?key&sid` -> `{ok: true}`;
`GET /index?key&u` (u: the source's player_api.php address with its login) -> `{state: "ready"
| "building" | "failed", age?, refreshing?, error?}`; `GET /search?key&u&q&limit` -> the same plus
`results: {live, movie, series: [entry]}` when ready, best first.

## Store (registry) budget

Each section is its own registry section holding one key, `v`. Lists are entries
`{r: ref, n: name (<= 40 chars), t: unix s, ...short extra keys}`, oldest first; `watched` is
stored as compact text. A full list drops its oldest entry, except `locks`, which refuses (a lock
never disappears silently), and `sources`, which refuses a ninth. Past the 14 KB budget, entries
drop oldest-first from history, positions, watched, mylist, hidden, favorites, in that order,
before the write (so the registry has room for it). sources, settings and locks never drop: a
write that would leave them less than `st_listReserve()` (4 KB) of the budget is refused, as is
a write the registry itself refuses; setters return false, `st_isFull()` is true, and the caller
says storage is full. Source fields are capped (`src_maxLength`: addresses 1,024 characters, user
agent 200, user name and password 256) and long group names are cut in lock keys
(`par_groupKey`). Setters flush, except `st_setPosition` and the player's Recently watched write
(the player calls `st_flush()` when playback ends). Worker tasks call `st_pin()` per request: their
Store and session reads then cross to the render thread at most once a second.
`st_setWatchedMany(refs, on)` marks a season or series with one write. Favorites and history
entries may carry `g` (the group file index the item came from, so a list can open it without
a search); `st_toggleFavorite` and `st_addHistory` take it as an optional info argument. Every
write sets `m.global.storeChanged`, which also tells other components to reload their cached
copy. Settings defaults live in `st_defaultSettings()`; areas add their keys there (start screen,
including `lastChannel`; `rememberLastChannel` and `liveLast` for Live TV; `guideSource`;
`vodSort`, `vodHideWatched`, `vodSource`; `recentSearches`; `xtreamXmltv`; the parental keys). Device check:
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
  `m.stFakeRegistry = {}`), no `roUrlTransfer`, no `roFileSystem` (`newTest()` sets
  `GetGlobalAA().uTest`, and `u_fs` returns invalid then), no `cachefs:` (Cache falls back to `tmp:`),
  `ReadAsciiFile` throws on a missing file (use `u_readText`/`u_readJson`), `observeField` needs a
  component (`m.top`), and an associative array's `Lookup("next")`, `"count"` and other method
  names return the method, so check the type of what `Lookup` returns. bsc also refuses `pos`,
  `box`, `tab` and other builtin names as variables.
- `npm run build`: `bsc` with zero diagnostics, writes `out/tsrust-iptv-roku.zip`.
- Not yet confirmed on a device (each area's tests mock or skip these): `roEVPDigest` SHA-1 and
  SHA-256, `roByteArray.ReadFile` with an offset and `AppendFile`, `roFileSystem.Stat` and
  `Exists`, `roRegistrySection.Write` returning false when the registry is full,
  `CopyFile`/`MoveFile` on `cachefs:`, `roStreamSocket` servers, a `Cookie` header through
  `roUrlTransfer.AddHeader`, focus under the Scene's dialog, MarkupList/MarkupGrid paging on
  Rew/FF, and parse speed of large playlists and XMLTV feeds.
- Device checks (when a dev-mode Roku is reachable): sideload, then drive with ECP
  (`POST http://<roku>:8060/keypress/<Key>`) and take screenshots via the dev web server.
