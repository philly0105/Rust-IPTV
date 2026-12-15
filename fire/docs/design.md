# Tsrust IPTV for Fire TV: design

Status: direction set 2026-12-14. This file is the contract every contributor builds against.
When code and this file disagree, fix one of them in the same change.

## Goal

A sideloaded Fire TV app (Android, Fire OS 6 and later) that does what the Roku channel in
`roku/` does, driven entirely by the Fire TV remote. It loads M3U playlists, Xtream Codes accounts
and Stalker portals itself. Like the Roku channel, a private build can carry sources and the
settings of the home relay (`roku/relay/`, running on the owner's server) in an import file.

The Roku channel is the reference for behaviour: `roku/docs/design.md`, then the BrightScript in
`roku/app/components/`. Port its logic and its wording; don't invent protocol behaviour. This
file says only where the Fire TV app differs and how the Kotlin code is laid out. Where this
file is silent, do what the Roku channel does.

## What differs from the Roku channel

- Playback is direct first. ExoPlayer plays MPEG-TS, HLS, DASH, MP4 and MKV, so live channels
  and movies start on the provider's own address. The relay is the fallback (see Playback).
- No storage caps of 16 KB. Lists keep more entries (see Store) and nothing is evicted to make
  room for settings.
- Gzipped playlists and XMLTV guides are read (`GZIPInputStream`); the Roku's `gzip` error is
  not used.
- Up to 20 sources.
- Stalker portals that need a login and password stay unsupported, as on Roku.
- No Replay key on the Fire remote: "Last channel" is in the player menu, and on
  `KEYCODE_LAST_CHANNEL` where a remote has it.

Out of scope, as on Roku: recording, downloads, multi-view, external players, TMDB, Sports, the
web remote, IPTVnator backups, watch statistics, languages other than English.

## Platform rules (apply everywhere)

- Two Gradle modules. `:core` is plain Kotlin on the JVM: providers, parsers, the catalog
  worker, storage, every rule screens share. Nothing in `:core` imports `android.*` or
  `androidx.*`. `:app` is the Android app: Compose for TV (`androidx.tv.material3`), Media3
  ExoPlayer, Coil. Logic that can be tested without a device belongs in `:core`.
- The UI is drawn at 960x540 dp (Fire TV renders 1080p and 4K panels at xhdpi). Take a Roku
  pixel size and halve it for dp. Title-safe margins: 48 dp left and right, 27 dp top and bottom.
- Never block the main thread on I/O. Network, files and parsing run on `Dispatchers.IO`
  (through the `Catalog` and `EpgService` suspend functions, which switch dispatcher themselves).
- Never log stream URLs, credentials, tokens or MAC addresses (`Log.*`, `println`, exception
  messages shown or logged). Log ids and counts only. `OkHttp` logging interceptors are not
  used.
- Provider connection budget: panels count open requests against the account's connection
  limit. All provider API traffic goes through `Catalog`, one request at a time per app (a
  `Mutex`); guide downloads go through `EpgService`, one at a time; the player holds at most one
  stream. A preview stops before full-screen playback starts and the other way round. No
  speculative stream requests, and no second player instance for thumbnails.
- User-facing text lives in Android string resources, one file per area
  (`res/values/strings_<area>.xml`), never inline in Kotlin. `:core` returns codes and data, not
  sentences; `ui/Text.kt` maps `ErrorCode` to the what-to-do sentences of `str_errorText`.
- Images load through Coil with the app's shared `OkHttpClient`; they do not count against the
  provider budget (they are plain files on other hosts), as on Roku.
- No new third-party service. The Privacy section of `fire/README.md` lists every outside
  connection.

## Remote control model

| Roku key | Fire TV key | Constant in `ui/Keys.kt` |
| --- | --- | --- |
| arrows, OK, Back | D-pad, Select (`DPAD_CENTER`, `ENTER`), Back | |
| `*` options | Menu (`KEYCODE_MENU`), or a long press of Select | `isMenuKey` |
| Play | Play/Pause (`MEDIA_PLAY_PAUSE`, `MEDIA_PLAY`, `MEDIA_PAUSE`) | `isPlayKey` |
| Rewind / Fast forward | `MEDIA_REWIND` / `MEDIA_FAST_FORWARD` | `isRewKey`, `isFwdKey` |
| Replay | none; `KEYCODE_LAST_CHANNEL` where present | `isLastChannelKey` |
| (none) | `CHANNEL_UP` / `CHANNEL_DOWN` zap in the live player, page in lists | |
| (none) | `KEYCODE_GUIDE` opens the Guide | |

Everything else in the Roku design's "Remote control model" holds: focus is always visible
(accent ring or accent fill, never colour alone), Left from the leftmost column of a top-level
screen opens the nav rail, Back on a top-level screen goes Home and on Home asks "Exit Tsrust
IPTV?", pushed screens pop on Back and restore focus, Menu opens a context menu for the focused
thing, every screen shows a one-line key hint footer, Rewind and Fast forward jump a page in
lists and grids.

## Look

Colours are the Roku channel's (`roku/docs/design.md`, Look), in `ui/Theme.kt` as
`Tsr.colors` (bg, surface, surface2, surface3, selected, edge, fg, fgMuted, fgSubtle, accent,
accentFg, danger, success, live, scrim, plate). The seven accents and their ink colours are the
same. Type scale in sp: caption 12, body 14, title 17, headline 22, display 30. Focus animation
120 to 160 ms. Posters 2:3 (110x165 dp), channel logos on the light plate (64x36 dp), channel
rows 48 dp high. Layout constants (`Tsr.layout`): safeX 48, safeY 27, railCollapsed 88,
railExpanded 200, contentX 104, contentRight 912, hintsY 500, gap 12, radius 6.

## Layout and owners

```
fire/
  core/src/main/kotlin/com/philly/tsrustiptv/core/
    Model.kt        data classes, refs, quality, tag split, English groups      (foundation)
    Util.kt         text, URL, time and id helpers                              (foundation)
    Outcome.kt      Outcome<T>, ErrorCode                                       (foundation)
    Http.kt         Http interface, OkHttpHttp, FakeHttp for tests              (foundation)
    Cache.kt        the catalog cache on disk                                   (foundation)
    Store.kt        user state: sources, settings, lists                        (foundation)
    Provider.kt     the provider interface, ProviderRegistry                    (foundation)
    Demo.kt         the demo source                                             (foundation)
    Catalog.kt      the catalog worker                                          (foundation)
    Relay.kt        relay settings, addresses, answers, client                  (foundation)
    Parental.kt     lock decisions, adult detection, PIN check                  (foundation)
    Import.kt       the private import file                                     (foundation)
    Xtream.kt, Stalker.kt                                                       (providers)
    M3u.kt                                                                      (m3u)
    Xmltv.kt, Epg.kt, EpgService.kt                                             (epg)
    Live.kt         Live TV and player logic                                    (live)
    PlayerLogic.kt  playback decisions: fallback, resume, Up next, zapping      (player)
    Vod.kt          sorting, filters, resume, Up next, play requests            (vod)
    Search.kt, Home.kt                                                          (home)
    Sources.kt, SourcesWeb.kt                                                   (sources)
    SettingsModel.kt                                                            (settings)
  core/src/test/kotlin/...        one test file per source file, same owner
  app/src/main/java/com/philly/tsrustiptv/tv/
    MainActivity.kt, App.kt       start-up, the object graph (`App.get()`)      (foundation)
    ui/Theme.kt, Keys.kt, Text.kt, Nav.kt, Shell.kt                             (foundation)
    ui/widgets/                   shared widgets                                (foundation)
    player/PlayerEngine.kt        ExoPlayer construction and the video surface  (foundation)
    player/                       PlayerScreen and its overlays                 (player)
    ui/live/                      LiveScreen and its items                      (live)
    ui/guide/                     GuideScreen                                   (epg)
    ui/vod/                       VodBrowseScreen, MovieDetail, SeriesDetail    (vod)
    ui/home/                      HomeScreen, SearchScreen, LibraryScreen       (home)
    ui/sources/                   Sources, SourceEditor, PhoneAdd, Welcome, PhoneServer  (sources)
    ui/settings/                  SettingsScreen, PIN flows                     (settings)
  app/src/main/res/values/strings_<area>.xml   one per owner
  app/src/main/assets/import/sources.json      private, git-ignored
```

An area edits only its own files. To need something from a foundation file, add it to your own
area file instead (an extension function, a helper) and say so in your hand-off note; the
integration pass moves it if it belongs in the foundation. The foundation ships every screen as
a placeholder composable in the owner's folder, already wired into the router, so an area
replaces the body of its own file and never touches `Shell.kt`.

## Data model (`core/Model.kt`)

Kotlin data classes with `kotlinx.serialization`, one class per Roku item, with the same field
names as `roku/docs/design.md`, Data model: `Source`, `Group`, `Channel`, `Movie`, `Series`,
`Episode`, `Season`, `SeriesInfo`, `MovieInfo`, `Programme`, `StreamHeaders`. Ids are strings.
Provider keys (Stalker `cmd`, `direct`, `radio`, `hasFiles`, `series`, `mediaId`; M3U `catchup`,
`tvgShift`, `fmt`, `headers`, `ef`; Xtream `ext`) are nullable fields on the same classes, so a
screen passes the item back to `streamUrl` unchanged. The JSON codec is `Model.json`
(`ignoreUnknownKeys`, `explicitNulls = false`, `encodeDefaults = false`).

A ref is `sourceId|kind|id` with kind `live`, `movie`, `series`, `episode` (`ref`, `parseRef`).
`CatalogItem` is the sealed parent of Channel, Movie and Series for mixed lists.

## Cache (`core/Cache.kt`)

Same files as the Roku cache, under `<filesDir>/tsr/{sourceId}/`: `meta.json`,
`{kind}-groups.json`, `{kind}-g-{n}.json`, `search.txt` (`kind\tid\tgroupIndex\tname`),
`recent.json`, `episode-g-{n}.json` (M3U), `info-series-{id}.json`, `info-movie-{id}.json`,
`epg/` (owned by epg), and provider side files through `readText`/`writeText`. A sync writes
into `{sourceId}~new/` through a `SyncWriter` (`putGroups`, `putItems`, `keepKind`, `commit`,
`abort`) and the commit swaps it in, so readers never see half a catalog. The commit writes
`search.txt` and `recent.json` itself from what was put. `Cache` takes the root `File` in its
constructor, so tests run in a temp directory.

## Store (`core/Store.kt`)

User state in `<filesDir>/store/{section}.json`, loaded once, kept in memory, written
atomically (temp file, then rename) off the main thread. Sections and caps: sources (20),
settings, favorites (1,000), history (live, 50), positions (300), mylist (500), watched (5,000),
locks (500), hidden (1,000). A full list drops its oldest entry, except `locks` and `sources`,
which refuse. Entries have the Roku shape (`r` ref, `n` name, `t` unix seconds, short extra
keys such as `g` the group index and the episode keys `s`, `e`). The function set is the Roku
`st_*` set as methods (`sources()`, `saveSource`, `toggleFavorite`, `addHistory`,
`setPosition`, `continueWatching`, `toggleMyList`, `setWatchedMany`, `setLocked`, `setHidden`,
`setting`, `setSetting`, ...). `Store.changes` is a `StateFlow<StoreChange>` (`section`,
`stamp`) screens collect to redraw; `Store.sourcesChanged` is a `StateFlow<Int>`.
Settings defaults are the Roku `st_defaultSettings` keys.

Passwords and MAC addresses sit in the app's private files, which other apps cannot read.

## Catalog worker (`core/Catalog.kt`)

One `Catalog` for the app. Every function is `suspend`, switches to `Dispatchers.IO` itself and
returns `Outcome<T>` (`Outcome.Ok(data)` or `Outcome.Err(code, message)`). Functions that reach
a provider take the one provider `Mutex`; reads answered from the cache do not, so a long sync
never freezes browsing. Functions mirror the Roku ops:

| function | answers |
| --- | --- |
| `sync(sourceId, force)` | counts; progress on `Catalog.syncProgress: StateFlow<SyncProgress?>` |
| `groups(sourceId, kind)` | groups with `index` |
| `items(sourceId, kind, groupIndex)` | the group's items |
| `itemsByRef(sourceId, kind, ids)` | resolved items in the order asked, through `search.txt` |
| `movieInfo`, `seriesInfo` | cached after the first answer (M3U series info rebuilt each time) |
| `streamUrl(sourceId, kind, item, start?, duration?)` | `StreamAddress(url, format, headers)` |
| `account(sourceId)` | `Account?` |
| `shortEpg(sourceId, channel)` | the provider's own listing, for the guide |
| `relayStart`, `relayLive`, `relayPing`, `relayStop` | see Playback |
| `forget(sourceId)` | removes a deleted source's cache |

Providers implement `Provider` (`sync`, `movieInfo`, `seriesInfo`, `streamUrl`, `account`,
`shortEpg`) as plain blocking functions taking the `Source`, an `Http` and the `Cache`; the
worker calls them on its own dispatcher. `ProviderRegistry` maps `source.type` to one. The
foundation registers `demo`; `xtream`, `stalker` and `m3u` answer `unsupported` until their
areas land. `XtreamProvider.streamUrl` and `M3uProvider.streamUrl` build the address without a
request, as on Roku.

Error codes: `network`, `auth`, `expired`, `notFound`, `format`, `unsupported`, `parse`,
`storage`, `limit`, `unknown`.

After a successful sync the worker stores `lastSync` and `counts` on the source. At start-up
and every hour while the app is open, sources older than 12 hours sync in the background.

Search matching and ranking (`Search.kt`, home) reads `search.txt` through the cache; the
worker exposes it as `search(query, limit)` by calling the registered `SearchEngine`.

## Guide (`core/EpgService.kt`, epg)

Same contract as the Roku EpgTask as suspend functions: `range`, `nowNext`, `ingest`, with
`EpgService.progress: StateFlow`. Provider listings come only through `Catalog.shortEpg`.
XMLTV is streamed and parsed in chunks; it never holds a whole feed in memory.

## Navigation and screens (`ui/Nav.kt`, `ui/Shell.kt`)

`Navigator` holds the screen stack as state. A screen is a `@Composable` taking its params and
gets the navigator from `LocalNav.current`:

- `nav.push(Route, params)`, `nav.replace`, `nav.go(railId, params)` (clears the stack),
  `nav.close(result)`; the screen below reads the result with `nav.resultFor(...)`.
- `nav.play(PlayRequest)` opens the player over everything; the screen below is told when it
  returns (`from = "player"`, the item and index it ended on).
- `nav.toast(text, kind)`, `nav.hints(list)` for the footer, `nav.dialog { ... }` for a
  `ContextMenu`, `ConfirmDialog`, `KeyboardDialog` or `PinDialog`.
- Rail ids: `home live guide movies series search library sources settings`.

A screen that is covered stays composed but is not focusable; previews and timers stop when
`LocalScreenActive.current` turns false. Focus is restored to the last focused node of the
screen when it comes back (the shell's `FocusRestorer`).

`PlayRequest` has the Roku fields: `mode` (live, vod, catchup), `sourceId`, `item`, `list`,
`index`, `startPosition`, `title`, `subtitle`, `kind`, `groupName`, `groupIndex`, catch-up
`start`, `duration`, `programme`, and for episodes `seriesRef`, `series`, `seriesId`, `season`.

App-wide state hangs off `App.get()`: `store`, `cache`, `catalog`, `epg`, `relay` (the relay
settings or null), `parental` (session unlock), `http`.

### Widgets (`ui/widgets/`)

`ActionButton`, `NavRail`, `KeyHints`, `Toast`, `ContextMenu`, `ConfirmDialog`,
`KeyboardDialog` (an on-screen keyboard driven by the D-pad, plus the system keyboard for a
paired one), `PinDialog`, `Spinner`, `ProgressBar`, `LogoPlate`, `PosterCard`, `ChannelRow`,
`EmptyState`, `FocusRing` (the modifier every focusable uses). Lists are `LazyColumn`,
`LazyRow` and `LazyVerticalGrid` with stable keys.

## Playback (`player/`, `core/PlayerLogic.kt`)

`PlayerEngine` (foundation) builds the one ExoPlayer with the shared `OkHttpClient`, provider
headers (`User-Agent`, `Referer`, `Origin`), and exposes a `VideoSurface` composable. Live TV's
preview and the full-screen `PlayerScreen` both use it; only one plays at a time.

The player asks `Catalog.streamUrl`, sets the MIME type from the address (`.m3u8` HLS, `.mpd`
DASH, `.ts` MPEG-TS, else progressive), and plays. Xtream live is asked for `.ts` (ExoPlayer
plays it and it is the panel's cheapest output), catch-up as the provider gives it.

Relay fallback, only for the source the relay settings name and only when they exist:

- Movie or episode: on a playback error, on 18 seconds of buffering without progress, or when
  the file has an audio track and none of them can be decoded (ExoPlayer reports the track as
  unsupported), the player stops the direct stream, then calls `relayStart(mode = copy)` from
  the current position. If that errors or stalls it retries once with `compat`. While a relay
  session plays it sends `relayPing` every 15 s and `relayStop` when it ends. Seeks inside the
  relay playlist are local; a seek outside it restarts the relay at the new offset
  (`offset` + the playlist's own time is the title position).
- Live: on a playback error or 18 seconds of buffering, retry direct once, then `relayLive`.
- The direct stream is released before the relay is asked, so the provider never sees two
  connections.

The relay serves one session at a time for the whole house: starting one on the Fire TV ends
the Roku's. Playing direct first keeps the two apart most of the time.

Everything else is the Roku player: banner with now and next, channel list and mini guide over
the picture, zapping (Up/Down and Channel Up/Down), last channel, audio and subtitle tracks,
sleep timer, stream info, resume, position saved every 10 s and on exit, watched past 92%,
Up next 20 s before the end of an episode with a 10 s countdown.

## Private import (`core/Import.kt`)

`assets/import/sources.json` has the Roku format: a list of sources, or
`{"sources": [...], "relay": {"url", "key", "sourceName" | "sourceId"}}`. On first start (and
when the file's hash changes) its sources are added if no saved source has the same type and
address, and the relay settings are kept in `App.relay`. Without the file the app starts at the
Welcome screen. Nothing logs the relay address or key.

## Add from phone (`ui/sources/PhoneServer.kt`, sources)

As on Roku: an HTTP server on port 8888 of the TV's network address, only while the screen is
open, every page under a random six-digit code, shown as text and a QR code (zxing), closing
after 10 wrong codes, no outside connections. The pages are the Roku's (`SourcesWeb.brs`).

## Testing

- `./gradlew :core:test` runs the JVM tests. Port the Roku tests of the file you port
  (`roku/tests/*.test.brs`); the fixtures are shared and reached through the `fixtures` system
  property (`Fixtures.text("xtream/...")` in `core/src/test`). Network code is tested against
  `FakeHttp`.
- `./gradlew :app:assembleDebug` must build with no warnings turned into errors; run it before
  handing off.
- Device checks run on the Android TV emulator and on the Fire TV over `adb` (`fire/README.md`).
- Run only the tests that cover your change while you work; run the whole `:core:test` once
  before handing off.
