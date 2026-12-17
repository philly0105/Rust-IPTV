# Tsrust IPTV for Fire TV: design

Status: direction set 2026-12-14. This file is the contract every contributor builds against.
When code and this file disagree, fix one of them in the same change.

## Goal

A sideloaded Fire TV app (Android, Fire OS 6 and later) that does what the Roku channel in
`roku/` does, driven entirely by the Fire TV remote. It loads M3U playlists, Xtream Codes accounts
and Stalker portals itself. Like the Roku channel, a private install can carry sources and the
settings of the home relay (`roku/relay/`, running on the owner's server) in an import file,
pushed next to the app rather than built into it (see Private import).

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
    Xtream.kt, Stalker.kt, XtreamIndexer.kt                                     (providers)
    M3u.kt, M3uParser.kt, M3uCatchup.kt                                         (m3u)
    Xmltv.kt, Epg.kt, EpgGuide.kt, EpgService.kt                                (epg)
    Live.kt         Live TV and player logic                                    (live)
    PlayerLogic.kt  playback decisions: fallback, resume, Up next, zapping      (player)
    Vod.kt          sorting, filters, resume, Up next, play requests            (vod)
    Search.kt, Home.kt, HomeData.kt                                             (home)
    Sources.kt, SourcesWeb.kt                                                   (sources)
    SettingsModel.kt                                                            (settings)
  core/src/test/kotlin/...        one test file per source file, same owner
                                  (Fixtures.kt: the shared fixtures and TestApp, foundation;
                                  ProviderFakes.kt, StalkerFakes.kt: providers)
  app/src/main/java/com/philly/tsrustiptv/tv/
    MainActivity.kt, App.kt       start-up, the object graph (`App.get()`)      (foundation)
    ui/Theme.kt, Keys.kt, Text.kt, Nav.kt, Shell.kt                             (foundation)
    ui/widgets/                   shared widgets                                (foundation)
    player/PlayerEngine.kt        ExoPlayer construction and the video surface  (foundation)
    player/                       PlayerScreen, PlayerSession, PlayerBackend, overlays  (player)
    ui/live/                      LiveScreen, LiveState, LiveItems              (live)
    ui/guide/                     GuideScreen, GuideState, GuideRow             (epg)
    ui/vod/                       VodBrowseScreen and its model, MovieDetail, SeriesDetail  (vod)
    ui/home/                      HomeScreen, SearchScreen, LibraryScreen       (home)
    ui/sources/                   Sources, SourceEditor, PhoneAdd, Welcome, PhoneServer  (sources)
    ui/settings/                  SettingsScreen, PIN flows                     (settings)
  app/src/main/res/values/strings.xml          shared text                      (foundation)
  app/src/main/res/values/strings_<area>.xml   one per owner; names start with the area
  app/src/main/res/drawable/ic_*.xml           24 dp white glyphs, tinted when drawn
```

An area edits only its own files. To need something from a foundation file, add it to your own
area file instead (an extension function, a helper) and say so in your hand-off note; the
integration pass moves it if it belongs in the foundation. Every screen is wired into the router
in `Shell.kt`, and the names the foundation wired into `:core` stay: the objects
`XtreamProvider`, `StalkerProvider` and `M3uProvider` (registered by
`ProviderRegistry.default()`), the object `CatalogSearch` (the catalog's `SearchEngine`) and the
class `EpgService(catalog, cache, store, http)` (built by `App`).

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
body isn't JSON), `http.download(url, file, opts, onProgress)` streams to a file, and
`http.abort(thread)` aborts the request a thread waits on (a blocked socket read ignores an
interrupt). Big provider answers (Stalker `get_all_channels`, Xtream's item lists) are downloaded
to a temp file and read back a row at a time (`forEachRow` over `JsonScanner` in `Xtream.kt`),
each row parsed and converted on its own, so neither the body String nor the whole tree is held.
`HttpOptions`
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
(`putGroups` sets each group's `index` and cleans its name, `putItems`, `keepKind`, `dropKind`,
`file(name)` for provider catalog files, `commit(counts, complete) { meta -> meta }`, `abort`),
and the commit swaps it in under a write lock, so readers never see half a catalog. The writer
builds `search.txt` and `recent.json` itself as items are put, and encodes each group file
straight to the file (`encodeToStream`), never the whole group as one String. `dropKind` takes
back everything staged for a kind (group files, index lines, recent entries), for a section that
failed partway; `keepKind` after it carries the last catalog's rows over. A complete commit (the
default) writes an empty groups list for a kind the sync wrote none for, so a reader takes it as
empty instead of syncing again; an early commit of a sync still fetching (Stalker's channels
before its movies) passes `complete = false` and leaves it missing, which reads as not there yet.
Reads are typed: `meta` (a `Meta`), `groups`, `items`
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
never freezes browsing. A cancelled caller interrupts its worker thread and aborts the request it
waits on (`Http.abort`), which frees the queue at once; relay requests are the exception (see
below). An exception inside a provider becomes an `unknown` error, and so does an
`OutOfMemoryError` (only that error), so an answer too big for the heap is a failed sync, not a
crash at every start. Functions mirror the Roku ops:

| function | answers |
| --- | --- |
| `sync(sourceId, force)` | counts; progress on `Catalog.syncProgress: StateFlow<SyncProgress?>` |
| `groups(sourceId, kind)` | groups with `index`, names cleaned, other languages left out per the `groupLanguage` setting; a missing groups file syncs once, and a kind still without one after that answers an empty list until the next sync |
| `items(sourceId, kind, groupIndex)` | the group's items; `channels`, `movies`, `series` are the typed forms |
| `itemsByRef(sourceId, kind, ids)` | `ItemHit`s in the order asked, through `search.txt` |
| `recent(sourceId)` | the newest movies and series (`recent.json`) |
| `movieInfo`, `seriesInfo` | cached after the first answer (M3U series info rebuilt each time); Xtream series details carry the series' name and poster, marked `SeriesInfo.v = 1`, and a file cached before reads `v = 0` and is asked for again inside the provider queue: a new answer replaces it, a panel that no longer has the series (`notFound`) gets the old details marked so they are asked once only, and any other error serves the old details as they are |
| `streamUrl(sourceId, kind, item, start?, duration?)` | `StreamAddress(url, format, headers)` |
| `account(sourceId)` | `Account?` |
| `shortEpg(sourceId, channel)` | the provider's own listing, for the guide |
| `relayStart(sourceId, kind, item, ss, mode)`, `relayLive(sourceId, channel)`, `relayPing(sourceId, sid)`, `relayStop(sourceId, sid)` | a `RelayStream`, or nothing; see Playback |
| `search(query, limit)` | `ItemHit`s from the `SearchEngine`; for the relay's source, from the relay (below) |
| `indexWhole(sourceId, kind)` | the background index's whole-list pass (below): how many categories it wrote; `cancelled` when it gave way |
| `forget(sourceId)` | removes a deleted source's cache |
| `clearAll()` | removes every source's cache (Clear cache, Reset) |

The Roku `liveList` op has no counterpart: a screen holds its channel list itself. Parental
filtering stays with the caller, as on Roku (`Parental.filterGroups`, `filterItems`); only
`search` applies it, before the limit.

What may run beside a sync: cached reads, `search`, a stream address the provider builds
locally, and the relay calls. The relay holds the one provider connection of its source while it
plays, so relay starts and stops, and the stream addresses of the relay's source, queue on their
own relay lock instead of the provider queue: a direct start of that source waits for a relay
stop in flight, but not behind a sync. The two locks nest only relay first. `relayPing` takes
neither. A relay request is not aborted when its caller is cancelled (the relay would keep the
provider connection while a direct start went ahead); when it then answers with a session for a
caller that is gone, the worker stops that session by its sid before letting go of the relay lock.

`clearAll` (Settings' Clear cache and Reset, after `EpgService.reset`) cancels the provider call in
flight and every call already queued, without cancelling their callers: they answer `cancelled`,
so no sync commits into the wiped cache, and a screen that started one reports no failure for it
(nor for a source deleted while its sync waited). A generation
counter does it: a call reads it before waiting for the queue and answers `cancelled` when it
changed. Calls made after `clearAll` run after the wipe. Clear cache then syncs every source
unforced (Refresh all forces): `meta.json` is gone, so each source syncs once, and one a screen
synced meanwhile (Home, Live TV) answers from its fresh catalog instead of syncing again.

Providers implement `Provider` (`sync`, `movieInfo`, `seriesInfo`, `streamUrl`, `account`,
`shortEpg`, and `loadGroup` for catalogs whose meta says `lazy`) as plain blocking functions
taking the `Source` and a `ProviderEnv` (`http`, `cache`, `store`); `sync` also takes a
`SyncReporter` (`progress.report(stage, done, total)`) and `streamUrl` a `StreamRequest` (`kind`,
`item`, `start`, `duration`). The worker calls them on its own dispatcher. A provider sets
`streamUrlIsLocal` when it builds the address without a request (demo, Xtream, M3U), so
`streamUrl` then answers without waiting behind a sync, and `cachesSeriesInfo = false` when its
series info must be rebuilt each time (M3U). `ProviderRegistry.default()` maps `source.type`
(`demo`, `xtream`, `stalker`, `m3u`) to one.

Error codes (`ErrorCode`, with the Roku name in `id`): `network`, `auth`, `expired`, `notFound`,
`format`, `unsupported`, `parse`, `storage`, `limit`, `cancelled` (the caller went away; never
shown), `unknown`.

After a successful sync the worker stores `lastSync` and `counts` on the source. At start-up
and every hour while the app is in front, sources older than 12 hours sync in the background
(`App.refreshStale`, run by the shell); no new round starts while the app is away.

Search matching and ranking (`Search.kt`, home) reads `search.txt` through the cache
(`cache.forEachIndexLine`, `parseIndexLine`); the worker exposes it as `search(query, limit)` by
calling its `SearchEngine`, `search(query, sources, limit, cache, keep)`, where
`keep(ref, groupName)` refuses what parental controls and the Categories setting hide.

An Xtream sync fetches category lists only, so search knows nothing of a category nobody opened.
`XtreamIndexer` (providers) fetches the rest in the background. First the whole lists, series
then movies, unlike the Roku (which can't hold them and has the relay): `Catalog.indexWhole`
asks for the kind's whole list in one request (a large account's are 75 MB each, with hundreds of
categories), saves it to `xt-list.tmp`, reads it a row at a time and appends each row to the
spill file of each of its categories that has no items yet (`xt-spill/{groupIndex}`, rows held
in memory up to about 4 MB between appends), then writes those categories one at a time with
`writeLazyItems`, so search, browsing and Recently added see every title. Categories already
fetched stay as they are; one the list holds nothing for stays unfetched. Meta `wholeIndexed`
records the kinds done, and an Xtream sync carries it over with the categories it keeps, so the
lists are fetched once per catalog (again after Clear cache). The relay's source skips this: the
relay searches it. Measured on the 51k-series, 187k-movie account (desktop JVM): 10 s and 14 s,
under 15 MB of heap, 58 MB of cache. The pass queues behind the provider mutex like any provider
call but gives way: a provider call that is waiting or arrives while it runs cancels it (it
answers `cancelled`), and the indexer cancels it when a stream starts, the player opens or the
app goes away; it starts over from the beginning of the list 30 s later. After three failures a
kind is left to the category passes until the app restarts. Then one category at a time through
`Catalog.items` (so each fetch waits its turn in the provider queue): the series of the shown
categories the whole list left out, then the live channels. `App` starts one for the app's
lifetime on an IO thread once the graph is ready, with an idle gate: a fetch starts only after
the plan's idle time (3 s for the whole lists and series, 20 s for live) with no stream loaded,
the player closed and the app in front (`PlayerEngine.streaming`, `App.playerOpen`,
`App.inFront`). A category fetch already running when a stream starts finishes beside it, as a
sync does. `indexer.revision` (a `StateFlow`) goes up as newly indexed titles become findable; the
Search screen reruns the shown query on it once no search is running and the remote has been
left alone for a few seconds.

With relay settings, `search` asks the relay (`roku/relay/catalog.py`, `GET /search`) for the relay
source: a large account's lists (170 MB of JSON) are more than the TV should hold, so the relay
indexes the whole catalog and answers in milliseconds. It asks 150 rows per kind; each row is a
provider list entry, built into an item as a category fetch would, under the first of its
categories the catalog lists and `keep` lets through. Other sources, and the relay source while
the relay is down or still building its index (`Catalog.relayBuilding`), use the local index.
`XtreamIndexer.run` asks the relay to start its index (`GET /index`) when it starts, checks every
3 s while the relay builds and raises `revision` once it is ready, so Search runs again. Opening a
Search result calls `indexer.fetchLater(sourceId, kind, groupId)`: after 5 s idle the indexer
fetches that category, so My List and Continue watching can find a title the relay found in a
category nobody opened.

## Parental controls (`core/Parental.kt`)

The Roku `par_*` set on one `Parental(store)`: `isLocked`, `isHidden`, `needsPin`,
`isGroupLocked`, `groupNeedsPin`, `filterGroups`, `filterItems`, `snapshot()` for long lists,
`setPin`, `clearPin`, `checkPin` (unlocks the session), `verifyPin`, `lock`, `retryAfter`, and the
statics `Parental.groupKey`, `isAdultGroup`, `describeKey`, `isValidPin`, `isWeakPin`. The session
unlock is `parental.unlocked`, a `StateFlow<Boolean>`. `pinError()` answers a `PinError` code
that `ui/Text.kt` words (`pinErrorText`). The PIN is stored as a salted SHA-256.

The session unlock ends on Exit, when the activity finishes, and when the app leaves the front
(Home, standby: `MainActivity.onStop`, not for a configuration change), since that is how a Fire
TV app is left. When it ended there, the root screen reopens on return, plain and with nothing
pushed over it (`Navigator.restartRoot`), so nothing loaded or revealed while unlocked stays on
screen; an open player stays, with its PIN pad, and the root reopens only when the player
closes (rebuilt behind the player, a Guide would ask the provider for listings while the stream
plays). Settings' "PIN entered on this visit" ends on
leaving too. Home's hero shows no details of a locked title (backdrop, plot, genre) until the
PIN, as its own page does.

## Guide (`core/EpgService.kt`, epg)

Same contract as the Roku EpgTask as suspend functions: `range`, `nowNext`, `ingest`, with
`EpgService.progress: StateFlow`. Provider listings come only through `Catalog.shortEpg`, one
channel at a time, cached per channel for 6 hours (an empty listing for 1 hour). `nowNext(...,
fetch = false)` answers from cached listings only and never waits on the provider queue. One
`nowNext` call fetches at most 12 listings (`fetchMax`) and leaves the channels past that out of
its answer; Live TV and the player's channel list, which mark the rows they ask so they are not
asked twice, ask those again in the same job while answers make progress, and a batch dropped
before its answer unmarks its rows. A channel is then not asked again for 10 minutes (or until its
programme ends) only once it was answered or the guide failed.
XMLTV is streamed and parsed in chunks; it never holds a whole feed in memory.

An XMLTV ingest keeps the programmes from now - 1 day to now + 3 days of the channels in the
loaded live groups of the cached catalog (matched by `epgId`, else by name key), one file per
channel. With no catalog yet, or an on-demand (Xtream) catalog with no group loaded, there is
nothing to match: the ingest is skipped, not failed, and the next ask tries again. A guide kept
while an on-demand catalog had groups not loaded is `partial`: a channel it does not hold falls
back to its provider listing. A guide is downloaded again after 12 hours or when the source's
guide addresses change, and on an on-demand catalog also, no sooner than an hour after it was
kept, once more live channels are loaded than it was kept with (a partial one also once every
live group is loaded).

Each download is kept as a new generation folder named in `index.json`. Committing it writes
`index.json`, then moves readers to the new index, and only then deletes the older generations. A
read that loses its file to that delete reads the new generation for the rest of its channels,
that one included, rather than answering "no guide".

The Guide screen reads its group list again after a sync that rewrites the catalog, keeping the
open row and channel by name and id, so a group row never loads another group's channels or
checks the lock under an old name.

The Guide screen sits under the tab bar: on the left the source, the open group and the groups
list; on the right a details panel for the focused programme above the grid of six channel rows.
A run of half hours without guide data is drawn as one cell and is one stop for Left and Right;
on an empty stretch past the screen each press moves the view two hours. Up from the grid's top
row or the first group goes to the tab bar; Back goes from the grid to the groups and from the
groups to the tab bar.

One ingest per source at a time: a second call, forced or not, joins the one queued or running
(a forced call makes a queued one download). Within 30 minutes of a failure for the same
addresses an unforced call answers that failure without downloading; Refresh guide forces it. An
ingest outlives the caller that started it. `reset()` (Clear cache and Reset, before
`Catalog.clearAll`) stops every ingest running or queued, returns once none can write any more,
and forgets the guide data held in memory and the remembered failures.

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
"Exit Tsrust IPTV?" on Home and Welcome (`Navigator.back`). Exit locks the parental session, as
closing the channel does on Roku, and so do the activity finishing and the app leaving the front
(see Parental controls). With the rail focused,
Right or Back closes it; Select on the open screen's item closes it too. While the rail opened
from a screen holds focus, that screen's `ScreenEntry.railOpen` is true and its late focus
requests (a list that loaded, a timer) do not take focus back (Live TV keeps its focus wish
until the rail closes); a screen chosen in the rail that
is still loading leaves focus in the rail, so another item can be picked at once.

A screen that is covered stays composed but is not drawn and not focusable; previews and timers
stop when `LocalScreenActive.current` turns false (it is also false while a dialog is open).

Focus. Every layer (a screen, a dialog, the player) is a `FocusLayer`: the D-pad cannot leave the
layer on top, and each `focusRing` element reports itself to its layer when it gains focus
(`Modifier.trackFocus()` does the same for a focusable built another way). When a layer comes
back on top, focus returns to that element unless something took focus meanwhile. A new layer
gets focus on the element marked `Modifier.defaultFocus()`, else on its first focusable; while a
layer has nothing focusable (a list still loading), the shell holds focus itself and offers it
again until the layer takes it, so keys always reach the shell; Left there, on a top-level
screen with no dialog or player up, opens the rail. Opening the rail lands on the open screen's
item.

`PlayRequest` has the Roku fields: `mode` (live, vod, catchup), `sourceId`, `item`, `list`,
`index`, `startPosition`, `title`, `subtitle`, `kind`, `groupName`, `groupIndex`, catch-up
`start`, `duration`, `programme`, and for episodes `seriesRef`, `series`, `seriesId`, `season`.
Two more: `fromStart` (the user asked for the beginning: `startPosition` is used as given and the
saved resume position skipped; without it a `startPosition` of 0 means "not given") and
`groupNames` (channel id to group name for a list that mixes groups, such as Favorites, Recently
watched or a Home or Search rail; the player checks the parental lock with, and shows, the tuned
channel's own group, falling back to `groupName`).

App-wide state hangs off `App.get()`: `store`, `cache`, `catalog`, `epg`, `relay` (the relay
settings or null), `parental` (session unlock), `http`, `okHttp` (the shared client), `player`
(the one `PlayerEngine`), `indexer` (the `XtreamIndexer`) and `scope` (a main-thread scope that
outlives screens). The graph is built off the main thread; `MainActivity` shows the shell once
`App.ready` completes. `MainActivity` is the one activity, launch mode `singleTask`, so every
launcher route reuses it. `App.foreground` is the instance that started last: only it touches
the player, so a finishing one whose callbacks arrive late leaves a newer one alone.
`App.inFront` is true while it is started, and `App.playerOpen` while the player screen is open
(setting a stream up included); the shell sets it.

### Widgets (`ui/widgets/`)

`FocusRing.kt`: `Modifier.focusRing` (the modifier every focusable uses), `FocusBox`,
`Modifier.defaultFocus`, `Modifier.trackFocus`, and `Modifier.focusLift` (a focused card grows to
`focusScale` and lights a halo: an accent glow on dark themes, a drop shadow on Daylight; the halo
reaches 12 dp out, so a clipping list needs that much content padding). `TsrShape` rounds at
`Tsr.layout.radius`. `Basics.kt`: `ActionButton` (40 dp; accent fill when focused, a raised
surface at rest, white with an edge on Daylight), `Spinner`, `ProgressBar`, `LogoPlate`,
`EmptyState` (an icon in a disc, a title, one line, an optional button that takes focus),
`KeyHints` (key caps; never wider than the content area: hints that don't fit whole are left out,
so list the important ones first), `Toast`. `Items.kt`: `PosterCard` (lifts on focus; a film mark
and the title stand in for a missing or loading image) and `ChannelRow` (accent fill, no growth:
it spans its list). `TopTabs.kt`. `Dialogs.kt`: `ContextMenu` (with `MenuItem`), `ConfirmDialog`,
`DialogScrim`, all on the same raised panel (light on Daylight over a darkened screen).
`KeyboardDialog.kt`: `KeyboardDialog` (an on-screen keyboard driven by the D-pad; a paired
keyboard types into it directly, Enter on it is Done, Play/Pause is Done, Rewind deletes) and
`PinDialog`. Lists are `LazyColumn`, `LazyRow` and `LazyVerticalGrid` with stable keys.

## Playback (`player/`, `core/PlayerLogic.kt`)

`PlayerEngine` (foundation, `App.get().player`) builds the one ExoPlayer with the shared
`OkHttpClient` and provider headers (`User-Agent`, `Referer`, `Origin`), and `VideoSurface(engine)`
draws it. Live TV's preview and the full-screen `PlayerScreen` both use it; only one plays at a
time: `engine.play(address, startMs)` replaces whatever played, `engine.stop()` gives the
connection back, `engine.player` is the ExoPlayer for listeners and tracks, `engine.streaming`
is true while a stream is loaded. The buffer holds up to 50 s or a fifth of the heap (16 to
48 MB), whichever is less: it lives on the Java heap, and ExoPlayer's default size target would
not fit on the device. ExoPlayer does not ask again when a load answers HTTP 4xx or a connection
limit code such as 509: that is the provider refusing, and asking again only counts more
connections against the account, so the error is reported at once.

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
- A stream that has played for 30 s earns its retry again, direct or relayed, so each drop of a
  long-playing stream gets its reconnect or relay restart, while one that dies at once does not
  loop. (The Roku gives a relay session one restart for its lifetime.)
- The direct stream is released before the relay is asked, so the provider never sees two
  connections. The other way round, a new stream (direct or relayed) waits for the last relay
  stop sent to be answered, whichever job or player sent it (Last channel, a superseded start,
  the app leaving and coming back).
- Stopping the relay: a session is stopped by its sid. A start that never answered (timeout, no
  connection) may still be running on the relay, so it is stopped with the wildcard sid "". A
  start the relay answered as failed left nothing of this app there, so no wildcard stop follows
  it: that could only end another device's session. A start answered for a caller that is gone
  is stopped by the catalog worker (see Catalog worker).

The relay serves one session at a time for the whole house: starting one on the Fire TV ends
the Roku's. Playing direct first keeps the two apart most of the time.

A guide listing is not fetched ahead of a stream address on the provider queue. On a tune or zap the player
shows now and next from cached listings only, and fetches the channel's listing once the stream
address is answered (or when the PIN pad is up and no stream is asked, unless the app is away). Live TV's preview drops
the listings in flight before asking for its address and asks the guide again once it is
answered.

When the app leaves the front (`onStop`), the player saves the position, gives the stream and
the relay session back, cancels a pending zap and writes the store; `MainActivity` stops the
engine; Live TV stops its preview (a pending address included) and its guide tick. Back in
front, the player starts again where it was, through the PIN pad when the channel or title is
locked and the session is not unlocked (it locked when the app left). An error left on screen
stays, unless its channel or title is locked: then the PIN pad replaces it, so Try again can't
play it without the PIN. Catch-up resumes where it was after the PIN, as movies and episodes do. A player opened while the app is stopped (a late Play, the Last channel start screen) starts as
away (`App.inFront`): it records what to play and where to resume, asks for nothing, and starts,
banner or title showing, when the app comes back. Within the player the PIN is asked in Hide
mode as well as Ask mode, because a list loaded while unlocked still holds locked channels and
episodes.

A zap shows the new channel at once and asks for its stream after a short pause, or after the
PIN. Until then the player's ref is ahead of the stream asked for, and an answer for that stream
is superseded: an address, a relay start (whose session is stopped at once by its sid), an error
or the stream's end is dropped, and nothing restarts the old channel or starts the new one early;
a start still waiting when the PIN pad opens is cancelled. Refusing the PIN goes back to the
channel that was playing, and starts it again unless it is still the stream loaded.

Last channel targets the channel watched before. A tune that may stop at the PIN pad (a zap, the
channel list, Last channel) keeps the channel it leaves as pending; it becomes the target only
once the new stream is asked for, and a refused PIN drops it. When a zap burst passed a channel
that was asked for but never played, and the PIN of the channel it ended on is refused, the
target from before that channel goes back. Last channel to a locked channel asks for the PIN
before it changes anything; refused, the channel playing goes on. Last channel to a source that
was deleted since says there is no last channel.

The screen is kept on while a picture should show, and may dim behind a PIN pad with no stream
loaded behind it (one the app gave back while away, or one that ended).

Playback speed (Menu, movies, episodes and catch-up only): 0.5x, 0.75x, Normal, 1.25x, 1.5x or
2x (`PlayerLogic.speedChoices`), set with ExoPlayer's playback speed, which stretches decoded
sound so its pitch stays natural and keeps the picture on the audio clock. The choice belongs to
the title that plays: every title (the next episode too) and every live channel starts at
Normal, and nothing is saved. Within the title it holds across retries and relay restarts
(`engine.play(..., speed)`), while `engine.play` without a speed, as Live TV's preview calls it,
plays at Normal. The bar shows a speed other than Normal beside Paused or Catch-up, and Stream
info adds a Speed row. Seeks, resume points, the watched mark and Up next work in the title's
own time; the sleep timer and the Up next countdown count wall-clock time. Two cases go back to
Normal with a toast. Sound sent to the TV or receiver as it is (passthrough) can't change speed:
ExoPlayer reports the speed back as 1. And the relay sends a title at normal speed with about
90 s read ahead: faster playback uses that lead up and then stops to load every few seconds, so
buffering on a relayed stream that has already played (and wasn't sought in the last 5 s) drops
the speed.

Everything else is the Roku player: banner with now and next, channel list and mini guide over
the picture, zapping (Up/Down and Channel Up/Down), last channel, audio and subtitle tracks,
sleep timer, stream info, resume, position saved every 10 s and on exit, watched past 92%,
Up next 20 s before the end of an episode with a 10 s countdown.

What the player draws (`PlayerOverlays.kt`) uses Midnight's palette with the chosen accent in every
theme (`PlayerTheme`; the options panel and the "other versions" card are dialogs, so they wrap
themselves in it). Text over the picture sits on a black gradient: the live banner and the movie
bar at the bottom, with their key hints on the row every screen uses; the movie title at the top
for its first seconds. The live banner shows the channel number, logo, name, badges (LIVE or
Paused, quality, CC, more than one audio track, catch-up, favorite), the group and place in the
list, the clock and sleep timer, and now (time, minutes left, progress) and next. The movie bar
shows the title and episode line, Catch-up, speed and Paused badges, a seek bar whose pending
target rides above the knob, the time played, what is left and when it ends at the speed it plays,
and after Down the buttons. The channel list (Left), the mini guide (Right) and the options panel
(Menu) are one kind of side panel: a header, rows filled with the accent while focused, the row
that plays or is on now in the selected colour, key hints at the bottom. The options panel shows
each setting's current value (audio track, subtitles, sleep timer, speed, picture shape); Back from
one of its choice lists goes back to it, Menu closes it. Loading and buffering show a spinner with
what the player is doing; an error shows a card with the reason, Try again (Select) and the other
keys; a file this device can't decode, or one that never starts, shows a card with Find other
versions, and Back keeps watching or waiting.

## Settings (`ui/settings/`, `core/SettingsModel.kt`)

Settings is the gear tab. It has no page title (the tab says where you are): the section list
sits on the left from `contentX`, the open section's heading and options on the right, both from
`contentTop` to `contentBottom`. `SettingsModel` gives the sections, rows and choices as data
(with the text through `Words`, the `settings_*` strings); the screen draws them. Sections, in
order:

- **Appearance**: Theme, Accent color and Clock. Themes are cards, one per theme in `Tsr.themes`:
  a small preview drawn in that palette with the current accent (page, tab bar with an accent
  pill, a panel with a title and a muted line, tiles), the theme's name and a line about it
  (`settings_theme_blurb_<id>`). Accents are swatches with their names. Select on a card or
  swatch saves `theme` or `accent`, and the app re-themes at once. The one in use carries a check
  mark (themes also a ring in the text colour); focus grows a card or swatch and rings it in the
  accent. The player stays in Midnight whatever the theme.
- **Sources**: Sources is not a tab. The section list shows how many sources there are; the
  section has "Manage sources" and a row per source (its type and what it holds), each opening
  the Sources screen over Settings (`nav.push(Route.Sources)`); Back comes back here.
- **Playback**: Up next, Preview channels in Live TV, Remember the last channel, Start screen.
- **Filters**: Categories (English only or every language) and Channel quality.
- **Parental controls**, **Data** (refresh all sources, the account guide, clear cache, storage,
  reset) and **About**, as on Roku.

Keys: Up and Down move through the sections, each showing its options; Select or Right goes into
them; Back, or Left from a row or the start of a line of cards or swatches, comes back. In a
picker Left and Right move along a line and Up and Down between lines. Up from the first section
or the top of the options is plain focus movement into the tab bar (the section list is one focus
group, so Up from the options doesn't land on a section); Back on the section list falls through
to the shell, which moves focus to the tabs. Rewind and Fast forward page through a long section.
The footer shows what Select does and what Back does, plus Rew/FF on a long section.

## Private import (`core/Import.kt`)

The import file has the Roku format: a list of sources, or
`{"sources": [...], "relay": {"url", "key", "sourceName" | "sourceId"}}`. Nothing is packaged
into the APK: the installer pushes the file to `<external files>/import/sources.json`
(`/sdcard/Android/data/<package>/files/import/`, see `fire/README.md`). On Fire OS 7 any app
with storage permission can write that folder, so the file is a one-time bootstrap
(`Import.fromFile`, called by `App` at start): it is read only while the Store has no sources and
no relay setting (an empty `relay` object counts as none), that is on first run or after Reset.
A file found otherwise is deleted unread, as is one over 1 MB. It is looked for only when the
process starts, so to import again the user resets in Settings, pushes the file, force-stops the
app and starts it. `Import.run` adds the file's sources unless a
saved source has the same type, address and user. Its relay settings are saved only when they
resolve to a source: a `sourceName` matching an Xtream source of the same file (bound to that
account's id, so renaming the account keeps the relay) or a `sourceId` that exists. A file
without relay settings leaves the saved ones as they are. The relay is written only after the
sources reached disk. The settings are kept in the Store setting `relay`, in the app's private
files, and `App.relay` checks them against the saved sources on each read. A file that was read
is deleted, also when it does not parse, except when the Store failed to write the import
(`Store.persisted`): the file is then kept, and since the Store is still empty the next start
imports it again. Without sources the app starts at the Welcome screen. Nothing logs the relay
address, the key or any value of the file.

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

What an area needs, with the file to read for the rest. Everything here is used by the screens,
so each has a working example in the tree.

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
