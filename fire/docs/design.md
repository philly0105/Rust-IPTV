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
| (none) | `KEYCODE_GUIDE` opens the Guide | `isGuideKey` |

Everything else in the Roku design's "Remote control model" holds: focus is always visible
(accent ring or accent fill, never colour alone), Left from the leftmost column of a top-level
screen opens the nav rail, Back on a top-level screen goes Home and on Home asks "Exit Tsrust
IPTV?", pushed screens pop on Back and restore focus, Menu opens a context menu for the focused
thing, every screen shows a one-line key hint footer, Rewind and Fast forward jump a page in
lists and grids.

How keys are handled (`ui/Keys.kt`): act on key down, and consume the key up of a key you used.
`Modifier.onKeys { key -> ... }` does both; it sees the keys the focused element didn't use, on
their way up to the shell. Select and Menu on a focusable go through `Modifier.focusRing(onClick,
onMenu)`: Select clicks on release, holding Select or pressing Menu calls `onMenu`. A screen
returns false for the keys it doesn't use; the shell then answers Back. Left into the rail is
plain focus movement: the rail sits left of the content, so Left from a screen's leftmost column
lands in it, and a screen that uses Left itself consumes the key.

Android TV routes `KEYCODE_GUIDE` to its own Live TV app before any app sees it (so does the
emulator); the shell's handling works only where the system delivers the key.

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
                                  (Fixtures.kt: the shared fixtures and TestApp, foundation)
  app/src/main/java/com/philly/tsrustiptv/tv/
    MainActivity.kt, App.kt       start-up, the object graph (`App.get()`)      (foundation)
    ui/Theme.kt, Keys.kt, Text.kt, Nav.kt, Shell.kt                             (foundation)
    ui/Placeholder.kt             what unbuilt screens show; goes when unused   (foundation)
    ui/widgets/                   shared widgets                                (foundation)
    player/PlayerEngine.kt        ExoPlayer construction and the video surface  (foundation)
    player/                       PlayerScreen and its overlays                 (player)
    ui/live/                      LiveScreen and its items                      (live)
    ui/guide/                     GuideScreen                                   (epg)
    ui/vod/                       VodBrowseScreen, MovieDetail, SeriesDetail    (vod)
    ui/home/                      HomeScreen, SearchScreen, LibraryScreen       (home)
    ui/sources/                   Sources, SourceEditor, PhoneAdd, Welcome, PhoneServer  (sources)
    ui/settings/                  SettingsScreen, PIN flows                     (settings)
  app/src/main/res/values/strings.xml          shared text                      (foundation)
  app/src/main/res/values/strings_<area>.xml   one per owner; names start with the area
  app/src/main/res/drawable/ic_*.xml           24 dp white glyphs, tinted when drawn
  app/src/main/assets/import/sources.json      private, git-ignored
```

An area edits only its own files. To need something from a foundation file, add it to your own
area file instead (an extension function, a helper) and say so in your hand-off note; the
integration pass moves it if it belongs in the foundation. The foundation ships every screen as
a placeholder composable in the owner's folder, already wired into the router, so an area
replaces the body of its own file and never touches `Shell.kt`.

The same holds in `:core`. `Xtream.kt`, `Stalker.kt`, `M3u.kt`, `Search.kt` and `EpgService.kt`
exist as placeholders that the foundation has already wired in: the objects `XtreamProvider`,
`StalkerProvider` and `M3uProvider` (registered by `ProviderRegistry.default()`, answering
`unsupported`), the object `CatalogSearch` (the catalog's `SearchEngine`, finding nothing) and the
class `EpgService(catalog, cache, store, http)` (built by `App`). Their areas replace the bodies
and keep those names and that constructor.

## Data model (`core/Model.kt`)

Kotlin data classes with `kotlinx.serialization`, one class per Roku item, with the same field
names as `roku/docs/design.md`, Data model: `Source` (with `Counts`), `Group`, `Channel`, `Movie`,
`Series`, `Episode`, `Season`, `SeriesInfo`, `MovieInfo`, `Programme`, `StreamHeaders`, `Catchup`,
`Account`, `StreamAddress`. Ids are strings; times are `Long` Unix seconds. Provider keys (Stalker
`cmd`, `direct`, `radio`, `hasFiles`, `series`, `mediaId`; M3U `catchup`, `tvgShift`, `fmt`,
`headers`, `ef`; Xtream `ext`; `needsInfo` on a movie rebuilt from a saved ref) are nullable
fields on the same classes, so a screen passes the item back to `streamUrl` unchanged. The JSON
codec is `Model.json` (`ignoreUnknownKeys`, `explicitNulls = false`, `encodeDefaults = false`).
The Roku normalisers (`mdl_channel` and friends) are the constructors; `Channel.withQuality()`
fills `quality` from the name.

A ref is `sourceId|kind|id` with kind `live`, `movie`, `series`, `episode` (`ref`, `parseRef`,
kind names in `Kind`). `CatalogItem` is the sealed parent of Channel, Movie and Series for mixed
lists and group files; `Playable` is the sealed parent of Channel, Movie and Episode, what
`streamUrl` and a `PlayRequest` take. `ItemHit` (`ref`, `kind`, `name`, `sourceId`, `groupIndex`,
`group`, `item`) is an item found through the search index.

`Util.kt` holds the Roku `u_` helpers under plain names (`cleanLabel`, `truncate`, `initials`,
`safeName`, `urlEncode`, `urlDecode`, `urlExtension`, `streamFormat`, `mergeHeaders`,
`parseOrigin`, `zapIndex`, `pageIndex`, `clockText`, `dayLabel`, `durationText`, `positionText`,
`fraction`, `uid`, `httpQuery`) and the lenient JSON reads providers need (`JsonElement?.text()`,
`.num()`, `.int()`, `.bool()`, `.obj()`, `.arr()`). Time helpers use `java.util.Calendar`:
`java.time` is missing on Fire OS 6.

## Outcome and HTTP (`core/Outcome.kt`, `core/Http.kt`)

`Outcome<T>` is `Outcome.Ok(data)` or `Outcome.Err(code, message)`; `err(code, message)` builds
the error, `getOrNull()`, `errOrNull()`, `map` and `then` read it. Messages are for the log and
never hold an address.

`Http` is blocking and has the Roku shape, so provider ports stay mechanical:
`http.get(url, opts)` gives `HttpResult(status, body, error)` (the body is kept for error
statuses), `http.getJson(url, opts)` gives `JsonResult(status, data, error)` (`format` when the
body isn't JSON), `http.download(url, file, opts, onProgress)` streams to a file. `HttpOptions`
carries `headers`, `userAgent`, `timeoutMs` (20 s; the whole request), `method`, `body`,
`contentType` and `isCancelled`. `httpErrorFor(status, failure)` is the Roku error mapping.
`OkHttpHttp` runs on the shared `OkHttpClient`; `FakeHttp` (in main, for every area's tests)
answers routes: `http.on("player_api.php", body = Fixtures.text("xtream/account.json"))`,
`http.on(match) { call -> HttpResult(...) }`, `http.onBytes(match, bytes)`, `http.fail(match)`,
and records `calls`.

## Cache (`core/Cache.kt`)

Same files as the Roku cache, under `<filesDir>/tsr/{sourceId}/`: `meta.json`,
`{kind}-groups.json`, `{kind}-g-{n}.json`, `search.txt` (`kind\tid\tgroupIndex\tname`),
`recent.json`, `episode-g-{n}.json` (M3U), `info-series-{id}.json`, `info-movie-{id}.json`,
`epg/` (owned by epg; `epgDir`), and provider side files through `readText`/`writeText`/`file`.
A sync writes into `{sourceId}~new/` through `cache.beginSync(sourceId)`, a `SyncWriter`
(`putGroups` sets each group's `index` and cleans its name, `putItems`, `keepKind`, `file(name)`
for provider catalog files, `commit(counts) { meta -> meta }`, `abort`), and the commit swaps it
in under a write lock, so readers never see half a catalog. The writer builds `search.txt` and
`recent.json` itself as items are put. Reads are typed: `meta` (a `Meta`), `groups`, `items`
(a `List<CatalogItem>` of the kind's class), `readMovieInfo`, `readSeriesInfo`, `recent`,
`findByIds` (items by id through `search.txt`), `forEachIndexLine`. For a provider that fetches
groups on demand (meta `lazy`): `writeLazyItems` adds one group to the committed catalog and its
index, `updateMeta` changes the meta. `Cache` takes the root `File` in its constructor, so tests
run in a temp directory.

## Store (`core/Store.kt`)

User state in `<filesDir>/store/{section}.json`, loaded once, kept in memory, written
atomically (temp file, then rename) off the main thread. Sections and caps: sources (20),
settings, favorites (1,000), history (live, 50), positions (300), mylist (500), watched (5,000),
locks (500), hidden (1,000). A full list drops its oldest entry, except `locks` and `sources`,
which refuse. Entries are `Entry` with the Roku shape (`r` ref, `n` name, `t` unix seconds, `p`
and `d` position and duration, `g` the group index, and the episode keys `s`, `e`). The function
set is the Roku `st_*` set as methods (`sources()`, `saveSource`, `updateSource(id) {
it.copy(...) }`, `deleteSource`, `toggleFavorite(ref, name, g)`, `addHistory`, `setPosition(ref,
name, position, duration, s, e)`, `continueWatching`, `toggleMyList`, `setWatchedMany`,
`setLocked`, `setHidden`, `list`, `keys`, ...). Settings are JSON values: `setting(key)`, the
typed reads `str`, `bool`, `int`, and `setSetting(key, value)`. `Store.changes` is a
`StateFlow<StoreChange>` (`section`, `stamp`) screens collect to redraw; `Store.sourcesChanged`
is a `StateFlow<Int>`. Settings defaults are the Roku `st_defaultSettings` keys. The constructor
reads the files, so the Store is built off the main thread; every method after that works in
memory and is safe from any thread. `Store(dir, async = false)` writes before a setter returns,
for tests.

Passwords and MAC addresses sit in the app's private files, which other apps cannot read.

## Catalog worker (`core/Catalog.kt`)

One `Catalog` for the app. Every function is `suspend`, switches to `Dispatchers.IO` itself and
returns `Outcome<T>` (`Outcome.Ok(data)` or `Outcome.Err(code, message)`). Functions that reach
a provider take the one provider `Mutex`; reads answered from the cache do not, so a long sync
never freezes browsing. A cancelled caller interrupts its request (the code is `cancelled`) and
frees the queue. An exception inside a provider becomes an `unknown` error. Functions mirror the
Roku ops:

| function | answers |
| --- | --- |
| `sync(sourceId, force)` | counts; progress on `Catalog.syncProgress: StateFlow<SyncProgress?>` |
| `groups(sourceId, kind)` | groups with `index`, names cleaned, other languages left out per the `groupLanguage` setting |
| `items(sourceId, kind, groupIndex)` | the group's items; `channels`, `movies`, `series` are the typed forms |
| `itemsByRef(sourceId, kind, ids)` | `ItemHit`s in the order asked, through `search.txt` |
| `recent(sourceId)` | the newest movies and series (`recent.json`) |
| `movieInfo`, `seriesInfo` | cached after the first answer (M3U series info rebuilt each time) |
| `streamUrl(sourceId, kind, item, start?, duration?)` | `StreamAddress(url, format, headers)` |
| `account(sourceId)` | `Account?` |
| `shortEpg(sourceId, channel)` | the provider's own listing, for the guide |
| `relayStart(sourceId, kind, item, ss, mode)`, `relayLive(sourceId, channel)`, `relayPing(sourceId, sid)`, `relayStop(sourceId, sid)` | a `RelayStream`, or nothing; see Playback |
| `search(query, limit)` | `ItemHit`s from the `SearchEngine` |
| `forget(sourceId)` | removes a deleted source's cache |

The Roku `liveList` op has no counterpart: a screen holds its channel list itself. Parental
filtering stays with the caller, as on Roku (`Parental.filterGroups`, `filterItems`); only
`search` applies it, before the limit.

Providers implement `Provider` (`sync`, `movieInfo`, `seriesInfo`, `streamUrl`, `account`,
`shortEpg`, and `loadGroup` for catalogs whose meta says `lazy`) as plain blocking functions
taking the `Source` and a `ProviderEnv` (`http`, `cache`, `store`); `sync` also takes a
`SyncReporter` (`progress.report(stage, done, total)`) and `streamUrl` a `StreamRequest` (`kind`,
`item`, `start`, `duration`). The worker calls them on its own dispatcher. A provider sets
`streamUrlIsLocal` when it builds the address without a request (demo, Xtream, M3U), so
`streamUrl` then answers without waiting behind a sync, and `cachesSeriesInfo = false` when its
series info must be rebuilt each time (M3U). `ProviderRegistry.default()` maps `source.type` to
one: `demo` works; `xtream`, `stalker` and `m3u` answer `unsupported` until their areas land.

Error codes (`ErrorCode`, with the Roku name in `id`): `network`, `auth`, `expired`, `notFound`,
`format`, `unsupported`, `parse`, `storage`, `limit`, `cancelled` (the caller went away; never
shown), `unknown`.

After a successful sync the worker stores `lastSync` and `counts` on the source. At start-up
and every hour while the app is open, sources older than 12 hours sync in the background.

Search matching and ranking (`Search.kt`, home) reads `search.txt` through the cache
(`cache.forEachIndexLine`, `parseIndexLine`); the worker exposes it as `search(query, limit)` by
calling its `SearchEngine`, `search(query, sources, limit, cache, keep)`, where
`keep(ref, groupName)` refuses what parental controls and the Categories setting hide.

## Parental controls (`core/Parental.kt`)

The Roku `par_*` set on one `Parental(store)`: `isLocked`, `isHidden`, `needsPin`,
`isGroupLocked`, `groupNeedsPin`, `filterGroups`, `filterItems`, `snapshot()` for long lists,
`setPin`, `clearPin`, `checkPin` (unlocks the session), `verifyPin`, `lock`, `retryAfter`, and the
statics `Parental.groupKey`, `isAdultGroup`, `describeKey`, `isValidPin`, `isWeakPin`. The session
unlock is `parental.unlocked`, a `StateFlow<Boolean>`. `pinError()` answers a `PinError` code
that `ui/Text.kt` words (`pinErrorText`). The PIN is stored as a salted SHA-256.

## Guide (`core/EpgService.kt`, epg)

Same contract as the Roku EpgTask as suspend functions: `range`, `nowNext`, `ingest`, with
`EpgService.progress: StateFlow`. Provider listings come only through `Catalog.shortEpg`.
XMLTV is streamed and parsed in chunks; it never holds a whole feed in memory.

## Navigation and screens (`ui/Nav.kt`, `ui/Shell.kt`)

`Navigator` holds the screen stack as state. A screen is a `@Composable` taking its params and
gets the navigator from `LocalNav.current`. A `Route` is a screen with its params:
`Route.Home`, `Route.Live(sourceId, groupId, channelRef, playLast)`, `Route.Guide`,
`Route.VodBrowse(kind)`, `Route.Search(query)`, `Route.Library`, `Route.Sources`,
`Route.Settings`, `Route.MovieDetail(sourceId, item, groupName, unlocked)`,
`Route.SeriesDetail(sourceId, item, groupName, unlocked)`, `Route.SourceEditor(sourceId)`,
`Route.PhoneAdd`, `Route.Welcome`.

- `nav.push(route)`, `nav.replace(route)`, `nav.go(route)` or `nav.go(railId)` (clears the
  stack), `nav.close(result)`; the screen below reads the result with `OnResult { result -> }`
  (`result.from == "screen"`, `result.value` what was passed to `close`).
- `nav.play(PlayRequest)` opens the player over everything; the screen below gets
  `OnResult` with `from == "player"` and a `PlayerResult` (the item and index it ended on).
- `nav.toast(text, kind)`; `ScreenHints(Hint(key, label), ...)` for the footer.
- Dialogs: `nav.menu(title, items) { id -> }`, `nav.confirm(title, message, confirmLabel,
  cancelLabel, danger) { yes -> }`, `nav.keyboard(title, message, text, secure) { text -> }`,
  `nav.pin(title, message, length) { pin -> error or null }`, or `nav.dialog { dismiss -> ... }`
  for anything else. A dialog is closed before its choice is reported, so the choice may push a
  screen, start the player or open the next dialog.
- Rail ids: `home live guide movies series search library sources settings` (`Rail.items`).

Back that no screen used pops a pushed screen, goes Home from another top-level screen, and asks
"Exit Tsrust IPTV?" on Home and Welcome (`Navigator.back`). With the rail focused, Right or Back
closes it; Select on the open screen's item closes it too.

A screen that is covered stays composed but is not drawn and not focusable; previews and timers
stop when `LocalScreenActive.current` turns false (it is also false while a dialog is open).

Focus. Every layer (a screen, a dialog, the player) is a `FocusLayer`: the D-pad cannot leave the
layer on top, and each `focusRing` element reports itself to its layer when it gains focus
(`Modifier.trackFocus()` does the same for a focusable built another way). When a layer comes
back on top, focus returns to that element unless something took focus meanwhile. A new layer
gets focus on the element marked `Modifier.defaultFocus()`, else on its first focusable; while a
layer has nothing focusable (a list still loading), the shell holds focus itself and offers it
again until the layer takes it, so keys always reach the shell. Opening the rail lands on the
open screen's item.

`PlayRequest` has the Roku fields: `mode` (live, vod, catchup), `sourceId`, `item`, `list`,
`index`, `startPosition`, `title`, `subtitle`, `kind`, `groupName`, `groupIndex`, catch-up
`start`, `duration`, `programme`, and for episodes `seriesRef`, `series`, `seriesId`, `season`.

App-wide state hangs off `App.get()`: `store`, `cache`, `catalog`, `epg`, `relay` (the relay
settings or null), `parental` (session unlock), `http`, `okHttp` (the shared client), `player`
(the one `PlayerEngine`) and `scope` (a main-thread scope that outlives screens). The graph is
built off the main thread; `MainActivity` shows the shell once `App.ready` completes.

### Widgets (`ui/widgets/`)

`FocusRing.kt`: `Modifier.focusRing` (the modifier every focusable uses), `FocusBox`,
`Modifier.defaultFocus`, `Modifier.trackFocus`. `Basics.kt`: `ActionButton`, `Spinner`,
`ProgressBar`, `LogoPlate`, `EmptyState`, `KeyHints`, `Toast`. `Items.kt`: `PosterCard`,
`ChannelRow`. `NavRail.kt`. `Dialogs.kt`: `ContextMenu` (with `MenuItem`), `ConfirmDialog`,
`DialogScrim`. `KeyboardDialog.kt`: `KeyboardDialog` (an on-screen keyboard driven by the D-pad;
a paired keyboard types into it directly, Enter on it is Done, Play/Pause is Done, Rewind
deletes) and `PinDialog`. Lists are `LazyColumn`, `LazyRow` and `LazyVerticalGrid` with stable
keys.

## Playback (`player/`, `core/PlayerLogic.kt`)

`PlayerEngine` (foundation, `App.get().player`) builds the one ExoPlayer with the shared
`OkHttpClient` and provider headers (`User-Agent`, `Referer`, `Origin`), and `VideoSurface(engine)`
draws it. Live TV's preview and the full-screen `PlayerScreen` both use it; only one plays at a
time: `engine.play(address, startMs)` replaces whatever played, `engine.stop()` gives the
connection back, `engine.player` is the ExoPlayer for listeners and tracks.

The player asks `Catalog.streamUrl` and plays the address as `PlayerEngine.typeOf(address)` says:
`.m3u8` is HLS, `.mpd` is DASH, `.ts` and the file containers are progressive (ExoPlayer tells
MPEG-TS, MP4 and MKV apart by their content). An address whose extension tells nothing follows
`format`: `dash`, `hls` (the Roku channel's guess), else progressive; when such a stream fails
to open, `play(address, startMs, type)` retries it as the other type. Xtream live is asked for
`.ts` (ExoPlayer plays it and it is the panel's cheapest output), catch-up as the provider gives
it. The shell calls `PlayerScreen(request)`; it stops playback and then calls
`nav.closePlayer(PlayerResult(item, index))`.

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
when the file's hash, kept in the setting `importHash`, changes) its sources are added if no
saved source has the same type, address and user, and the relay settings are worked out on every
start (`Import.run`) and kept in `App.relay`. Without the file the app starts at the Welcome
screen. Nothing logs the relay address or key.

## Add from phone (`ui/sources/PhoneServer.kt`, sources)

As on Roku: an HTTP server on port 8888 of the TV's network address, only while the screen is
open, every page under a random six-digit code, shown as text and a QR code (zxing), closing
after 10 wrong codes, no outside connections. The pages are the Roku's (`SourcesWeb.brs`).

## Testing

- `./gradlew :core:test` runs the JVM tests. Port the Roku tests of the file you port
  (`roku/tests/*.test.brs`); the fixtures are shared and reached through the `fixtures` system
  property (`Fixtures.text("xtream/...")`, `Fixtures.json`, `Fixtures.bytes`, `Fixtures.tempDir()`
  in `core/src/test`). Network code is tested against `FakeHttp`. `TestApp()` is a store, cache,
  parental and catalog in temp folders with the demo source saved and a `FakeHttp`.
- `./gradlew :app:assembleDebug` must build with no warnings turned into errors; run it before
  handing off.
- `./gradlew :app:testDebugUnitTest` runs the app's JVM tests (`app/src/test`): navigation rules
  and other app code that needs no device (`NavigatorTest`).
- Device checks run on the Android TV emulator and on the Fire TV over `adb` (`fire/README.md`).
- Run only the tests that cover your change while you work; run the whole `:core:test` once
  before handing off.

## Foundation API

What an area needs, with the file to read for the rest. Everything here is used by the
placeholder screens, so each has a working example in the tree.

The object graph (`App.kt`):

```kotlin
val app = App.get()          // store, cache, catalog, epg, parental, relay, http, okHttp, player, scope
```

Call the catalog (`core/Catalog.kt`). It is `suspend` and safe from the main thread:

```kotlin
LaunchedEffect(sourceId) {
    when (val out = app.catalog.groups(sourceId, Kind.LIVE)) {
        is Outcome.Ok -> groups = app.parental.filterGroups(out.data, sourceId, Kind.LIVE)
        is Outcome.Err -> error = errorText(context, out)        // ui/Text.kt
    }
}
val channels = app.catalog.channels(sourceId, group.index).getOrNull() ?: emptyList()
```

A sync that must outlive the screen runs on `app.scope`; progress is `app.catalog.syncProgress`:

```kotlin
app.scope.launch { app.catalog.sync(source.id, force = true) }
val progress by app.catalog.syncProgress.collectAsState()       // syncStageText(context, stage)
```

Read and write user state, and redraw when it changes (`core/Store.kt`):

```kotlin
val change by app.store.changes.collectAsState()                // any write
val sources by app.store.sourcesChanged.collectAsState()        // sources added, edited, synced
val favorite = remember(change, ref) { app.store.isFavorite(ref) }
app.store.toggleFavorite(ref(sourceId, Kind.LIVE, channel.id), channel.name, g = group.index)
app.store.setSetting("timeFormat", "24h"); val use24h = app.store.str("timeFormat") == "24h"
```

Navigate (`ui/Nav.kt`):

```kotlin
val nav = LocalNav.current
nav.push(Route.MovieDetail(sourceId, movie, group.name))
nav.go("live")                                                  // or nav.go(Route.Live(playLast = true))
nav.close("saved")                                              // the screen below: OnResult { it.value }
OnResult { result -> if (result.from == "player") last = (result.value as PlayerResult).item }
```

Show a dialog and a toast:

```kotlin
nav.menu(channel.name, listOf(MenuItem("fav", label, checked = favorite))) { id -> ... }
nav.confirm(title, message, confirmLabel = delete, danger = true) { yes -> if (yes) ... }
nav.keyboard(title, text = source.url) { typed -> ... }
nav.pin(context.getString(R.string.par_unlock_title), unlockPromptText(context, name)) { pin ->
    if (app.parental.checkPin(pin)) { open(); null } else pinErrorText(context, app.parental.pinError())
}
nav.toast(text, ToastKind.Success)
```

Set the key hint footer (in the screen's composable):

```kotlin
ScreenHints(
    Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_open)),
    Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label)),
)
```

Make something focusable (`ui/widgets/FocusRing.kt`). Accent ring by default, accent fill with
`FocusBox(fill = true)`:

```kotlin
Box(Modifier.size(110.dp, 165.dp).defaultFocus(index == 0).focusRing(onClick = { open(item) }, onMenu = { menu(item) }))
FocusBox(onClick = { play(channel) }, fill = true) { focused ->
    Text(channel.name, color = if (focused) Tsr.colors.accentFg else Tsr.colors.fg)
}
Modifier.onKeys { key -> if (key.isFwdKey) { pageDown(); true } else false }    // ui/Keys.kt
```

Play something. Full screen through the navigator; a preview through the engine directly:

```kotlin
nav.play(PlayRequest(mode = "live", sourceId = sourceId, item = channel, list = channels, index = i, title = channel.name))

val engine = app.player                                         // player/PlayerEngine.kt
if (LocalScreenActive.current) VideoSurface(engine, Modifier.size(320.dp, 180.dp))
when (val out = app.catalog.streamUrl(sourceId, Kind.LIVE, channel)) {
    is Outcome.Ok -> engine.play(out.data)
    is Outcome.Err -> ...
}
DisposableEffect(Unit) { onDispose { engine.stop() } }           // and when LocalScreenActive turns false
```

Look and text: `Tsr.colors`, `Tsr.type`, `Tsr.layout` (`ui/Theme.kt`); `errorText`,
`pinErrorText`, `unlockPromptText`, `dayText`, `syncStageText` (`ui/Text.kt`); the widgets of
`ui/widgets/`.

Write a provider or a test (`core/Provider.kt`, `core/src/test/.../Fixtures.kt`):

```kotlin
object XtreamProvider : Provider {
    override val streamUrlIsLocal get() = true
    override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
        val res = env.http.getJson(url, HttpOptions(userAgent = source.userAgent))
        if (!res.ok) return res.error!!
        val w = env.cache.beginSync(source.id)
        w.putGroups(Kind.LIVE, groups); w.putItems(Kind.LIVE, 0, channels)
        return if (w.commit(counts)) Outcome.Ok(counts) else err(ErrorCode.STORAGE)
    }
}

val app = TestApp()                                             // store, cache, catalog, FakeHttp, demo source
app.http.on("player_api.php", body = Fixtures.text("xtream/account.json"))
runBlocking { assertTrue(app.catalog.sync("demo").isOk) }
```
