# Tsrust IPTV for Fire TV: design

Status: direction set 2026-12-14. This file is the contract every contributor builds against.
When code and this file disagree, fix one of them in the same change.

## Goal

A sideloaded Fire TV app (Android, Fire OS 6 and later) that does what the Roku channel
(https://github.com/philly0105/roku-rust-iptv) does, driven entirely by the Fire TV remote. It loads
M3U playlists, Xtream Codes accounts and Stalker portals itself. Like the Roku channel, a private
install can carry sources and the settings of the home relay (`roku/relay/`, running on the owner's
server) in an import file, pushed next to the app rather than built into it (see Private import).

The Roku channel has its own repository; a path that starts with `roku/`, here and in the code's
comments, is a path in it. The Roku channel is the reference for behaviour: `roku/docs/design.md`,
then the BrightScript in `roku/app/components/`. Port its logic and its wording; don't invent
protocol behaviour. This file says only where the Fire TV app differs and how the Kotlin code is
laid out. Where this file is silent, do what the Roku channel does.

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

Out of scope, as on Roku: recording, downloads, multi-view, external players, TMDB, Game Day (the
desktop app's scores and match-ups), the web remote, IPTVnator backups, watch statistics, languages other than English.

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
  stream. A preview stops before full-screen playback starts and the other way round, except
  that full screen for the channel being previewed takes the preview's stream over as it is
  (one connection, never closed and opened again). No speculative stream requests, and no
  second player instance for thumbnails.
- User-facing text lives in Android string resources, one file per area
  (`res/values/strings_<area>.xml`), never inline in Kotlin. `:core` returns codes and data, not
  sentences; `ui/Text.kt` maps `ErrorCode` to the what-to-do sentences of `str_errorText`.
- Images load through Coil with the app's shared `OkHttpClient`; they do not count against the
  provider budget (they are plain files on other hosts), as on Roku. The loader (`App.onCreate`)
  decodes two images at a time, so a row of posters scrolling in leaves two of a Stick's four
  cores to the main and render threads; keeps decoded images that left the screen in a memory
  cache of 15% of the app's heap size; and keeps downloaded files in Coil's own disk cache (2% of
  the disk, 10 to 250 MB, in the app's cache folder). Its only fetcher is the one added there:
  Coil's service loader is off.
- A poster cell (the Movies and Series grid, the cards of Home, Library, Search and Streaming) hands Coil a `CellPicture` instead of an address. Once
  the cell's size is known, `CellPictures` asks for a smaller version of a poster on TMDB's image
  server (`image.tmdb.org/t/p/<size>/`, which panels hand out): the smallest that covers the cell
  grown by focus, and never a larger one than the panel named (`core/PosterSize.kt`). `w342` has a
  third of the pixels of `w600_and_h900`. When it fails or does not cover the cell, the panel's
  own address is loaded, once. Every other address stays as it is, and no host is asked that the
  panel did not name. Title pages and backdrops load the picture they were given; a title page
  in a service's look shows the cell's while its poster loads.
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
(a ring, or a pale fill with dark text, never colour alone), Up from the top row of a top-level
screen goes to the tab bar, Back on a top-level screen goes Home and on Home asks "Exit Tsrust
IPTV?", pushed screens pop on Back and restore focus, Menu opens a context menu for the focused
thing, every screen shows a one-line key hint footer, Rewind and Fast forward jump a page in
lists and grids.

How keys are handled (`ui/Keys.kt`): act on key down, and consume the key up of a key you used.
`Modifier.onKeys { key -> ... }` does both; it sees the keys the focused element didn't use, on
their way up to the shell. Select and Menu on a focusable go through `Modifier.focusRing(onClick,
onMenu)`: Select clicks on release, holding Select or pressing Menu calls `onMenu`. A screen
returns false for the keys it doesn't use; the shell then answers Back. Up into the tab
bar is plain focus movement: the bar lies over the content, so Up from a screen's top row lands in
it, and a screen that uses Up itself consumes the key.

Android TV routes `KEYCODE_GUIDE` to its own Live TV app before any app sees it (so does the
emulator); the shell's handling works only where the system delivers the key.

## Look

The interface is the desktop app's (its CHANGELOG entry "A new interface"), at the size of a
television and for a remote: one page, a bar along the top, a picture at the head of a page and
the app in the picture's colour. `ui/Theme.kt` holds it as `Tsr.colors`, `Tsr.type`, `Tsr.layout`
and `Tsr.look`.

The room. Every surface is worked out from one hue (`core/Room.kt`, the desktop's `room.ts` with its
constants), so there is no palette to choose:

- `Room.read` takes a picture's pixels and says which colour it lends (a `RoomSeed`: OKLCH chroma
  and hue), weighed so that the colour a person would name wins; `Room.flatterSeed` moves the hues
  that go muddy when they are darkened. A picture with nothing to read, and a title or channel
  without one, lends its name's colour (`Room.nameSeed`), the same one each time.
- `Room.colors(seed, theme)` gives the page, its surfaces, the quiet text, the tone of dark
  buttons and menus (`deep`), of raised things (`lift`), the pale of what is on (`accent`, with
  `accentFg` on it) and the room's own tone for marks (`light`). Text is white in every theme.
  `RoomTest` holds every hue and chroma in every theme to the contrast the text needs.
- The themes are the room with the lights down (Dark), up (Light) or off (OLED Black). The accents
  are rooms of one hue; the first, Picture (id `amber`, what every install has saved), follows the
  page. A `theme` saved when there were seven palettes is read as the nearest (`RoomTheme.of`):
  Daylight as Light, OLED as OLED Black, the others as Dark. The player is always in the dark room.
- A screen says which picture it is about by drawing `HeroArt` (or with `RoomFrom`), while it is
  on top; one with no picture keeps the colour the app had. The reading is made from what the
  image loader already decoded for the screen, off the main thread, so it asks nobody for
  anything, and is kept (`ArtReadings`). `RoomLight` keeps the last room for the next start.
- A new room is there at once for whatever is drawn in it, and the page itself washes over to it
  in 650 ms: `Tsr.wash` is the page's colour on its way, read only while drawing (`roomFill`,
  `meltDown`, `fadeInto`, `shadeAcross` in `ui/Room.kt`), so the change composes nothing. The new
  room itself composes the whole page once, so where the picture follows focus (Live TV, the
  Guide, Movies, Shows) it waits until focus has rested for 900 ms (`ROOM_REST_MS`).

The picture at the head of a page (`HeroArt`, `ui/widgets/HeroArt.kt`) runs behind the bar, lies in
the shade where the words are and melts into the page. An `Art` is wide, a poster (its upper part
over the right of the page) or a channel (its logo on its own colours). A new one dissolves in once
it has loaded, `HERO_REST_MS` (260 ms) after focus came to rest where it follows focus. The words
over it: the title (`Tsr.type.bill`, set smaller the longer it is), one line of facts, the plot, the
buttons.

Type: Geist, bundled in four weights (`res/font/geist_*.ttf`), loaded before the first screen
(`warmFaces`); a script it lacks is drawn in the system's face. Scale in sp: caption 13, body 15,
title 18, headline 24, display 32, and the bill at up to 50. Posters 2:3 (110x165 dp), stills and
channel cards 16:9, channel logos 64x36 dp in lists, on a plate only when they need one
(`LogoPlate` reads whether a logo brings its own ground and whether its ink is dark), list rows
48 dp high. Layout constants (`Tsr.layout`): safeX 48, safeY 27, tabsY 18, tabsH 42, contentX 48,
contentTop 72, contentRight 912, contentBottom 494, hintsY 504, gap 12, radius 10 (cards), sheet 20
(panels and dialogs).

Focus. A card, a pill or a chip has a white ring that stands off it by a dark gap, and a card
grows to 1.05; the ring reaches 5.5 dp past the edge, so a list that clips needs 12 dp of room at
its ends. What lies close between others (a list row, a guide cell, a tab, a key) is filled with
the pale tone instead and drawn in ink (`FocusBox(fill = true)`, `accentFg`). What is on without
focus (the open tab, the group shown, the row that plays) is filled too, a step quieter in the bar
and in lists. One button of a view is the white one (`ActionButton(primary = true)`); the others are
dark.

What a screen may set beyond colours is `Tsr.look`, a `TsrLook`: the card and button radii, the
focus time and growth, whether the ring stands off (`ringGap`) or lies inside the edge over a band
(`ringBand`), whether buttons are the app's pills, a halo and its colour, and a display face for
titles and headings (`TsrLook.heading(style)`). Its defaults are the app's; `ThemeTest` pins them.
`TsrScope(colors, look)` provides both for a subtree. `TsrTheme` and `PlayerTheme` call it with
the default look, and a Streaming service page gets its own through `LookScope` (see Streaming).
`focusRing`, `focusLift`, `FocusBox` and `ActionButton` read `Tsr.look`, so every focusable in
a service page takes its look without code of its own.

## Motion

Focus changes animate over `Tsr.look.focusMs` (140 ms; a service look uses 120 to 260 ms) and a
focused card grows to at most 1.08. Screens switch without animation. The only entrance is a
service's (see Streaming, Entrance): about a second of the service's own choreography over its
page, once per service while the app runs, skipped by any key, and off with Settings > Streaming
> Opening animation, a look level below Full, or a system animator duration scale of 0. An
entrance moves from its first frame; the page beneath builds its first screen a step a frame
while the opening plays, and the picture waits at its rest only when that screen is not whole
yet, so it gives way to a finished page. Animated values are
read in the draw or layer phase (`graphicsLayer`, `drawBehind`), so a running animation does not
recompose: a focus ring, a card's growth and halo and a row's or key's fill (`focusFill`) are
animated inside their modifier's node, and that animation is made the first time the element is
focused. A ring starts when focus arrives; growth and fills follow a `focused` flag through one
recomposition and so start a frame after the ring. The room's wash and a picture dissolving into
the next are the only motions longer than a focus change (see Look); both are read while drawing.
What a wash changes (the page's fill, the shade and melt over its picture, the fades at a list's
foot), a spinner and a caption that scrolls each draw in a layer of their own, so a frame of theirs
does not draw the screen again; a dissolving picture's layer modulates its alpha
(`CompositingStrategy.ModulateAlpha`) instead of being composited apart first. No blur: Fire TV draws
none before Android 12, so halos are stacked translucent shapes and an entrance that blurs on the desktop scales in from slightly off size here. Nothing repeats
forever on a screen except a spinner and a loading pulse, and animations and timers stop when
`LocalScreenActive` turns false.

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
    Room.kt         the colours of the app, worked out from a picture's         (foundation)
    Sources.kt, SourcesWeb.kt                                                   (sources)
    SettingsModel.kt                                                            (settings)
    Services.kt     the twelve services, facets, the quality badge              (streaming)
    ServiceDetect.kt, ServiceLanguage.kt  which service and language a category names  (streaming)
    TitleRules.kt, TitleMerge.kt  title cleaning, the merge key, copy rank      (streaming)
    ServiceRows.kt  a service page's rails, thresholds and row order            (streaming)
    StreamingGroups.kt  the categories that feed a service                      (streaming)
    StreamingFiles.kt   the index's files, formats and readers                  (streaming)
    StreamingBuild.kt   StreamingBuilder: parts, the merge, TitleBounds         (streaming)
    StreamingIndex.kt   the queries, start-up, refresh; StreamingQueries        (streaming)
    StreamingFilter.kt  ReadRules: the read-time rules                          (streaming)
    FeaturedDetails.kt  a featured title's details and their one request        (streaming)
  core/src/test/kotlin/...        one test file per source file, same owner
                                  (Fixtures.kt: the shared fixtures and TestApp, foundation;
                                  ProviderFakes.kt, StalkerFakes.kt: providers;
                                  StreamingFixtures.kt: synthetic catalogs, streaming)
  app/src/main/java/com/philly/tsrustiptv/tv/
    MainActivity.kt, App.kt       start-up, the object graph (`App.get()`)      (foundation)
    ui/Theme.kt, Room.kt, Keys.kt, Text.kt, Nav.kt, Shell.kt                    (foundation)
    ui/widgets/                   shared widgets                                (foundation)
    player/PlayerEngine.kt        ExoPlayer construction and the video surface  (foundation)
    player/                       PlayerScreen, PlayerSession, PlayerBackend, overlays  (player)
    ui/live/                      LiveScreen, LiveState, LiveItems              (live)
    ui/guide/                     GuideScreen, GuideState, GuideRow             (epg)
    ui/vod/                       VodBrowseScreen and its model, MovieDetail, SeriesDetail  (vod)
    ui/home/                      HomeScreen, SearchScreen, LibraryScreen       (home)
    ui/sources/                   Sources, SourceEditor, PhoneAdd, Welcome, PhoneServer  (sources)
    ui/settings/                  SettingsScreen, PIN flows, FontLicenceDialog  (settings)
    ui/streaming/                 the wall, service page, See all, featured title, rails,
                                  cards, entrance host, StreamingActions        (streaming)
    ui/streaming/look/            LookSpec, LookScope, Looks, DefaultLook, Faces,
                                  Entrances, Contrast                           (streaming)
    ui/streaming/looks/           <Name>Look.kt and <Name>Entrance.kt, one pair per service
  app/src/debug/java/com/philly/tsrustiptv/tv/debug/
    DebugSources.kt, StreamingSample.kt, StreamingDemoProvider.kt, DemoPosterFetcher.kt
                                  the debug sample and demo source              (streaming)
  app/src/release/java/com/philly/tsrustiptv/tv/debug/DebugSources.kt
                                  the release twin: the same members, all empty (streaming)
  app/src/main/res/values/strings.xml          shared text                      (foundation)
  app/src/main/res/values/strings_<area>.xml   one per owner; names start with the area
                                               (strings_streaming.xml for streaming)
  app/src/main/res/drawable/ic_*.xml           24 dp white glyphs, tinted when drawn
  app/src/main/res/font/geist_<weight>.ttf     the app's face                   (foundation)
  app/src/main/res/font/svc_<face>_<weight>.ttf  the looks' bundled faces       (streaming)
  app/src/main/assets/licenses/fonts/<face>.txt  each face's licence            (streaming)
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
`ids.idx` (where `search.txt` lists each id, see Reads by id), `recent.json`,
`episode-g-{n}.json` (M3U), `info-series-{id}.json`, `info-movie-{id}.json`,
`epg/` (owned by epg; `epgDir`), and provider side files through `readText`/`writeText`/`file`.
Beside those folders lies `home.json`, what the next start draws of Home before its first load
(`readHome`, `writeHome`, see Home and Library).
A sync writes into `{sourceId}~new/` through `cache.beginSync(sourceId)`, a `SyncWriter`
(`putGroups` sets each group's `index` and cleans its name, `putItems`, `carry`, `keepKind`,
`dropKind`, `file(name)` for provider catalog files, `commit(counts, complete) { meta -> meta }`,
`abort`), and the commit swaps it in under a write lock, so readers never see half a catalog. The
writer builds `search.txt` and `recent.json` itself as items are put, and encodes each group file
straight to the file (`encodeToStream`), never the whole group as one String. `dropKind` takes
back everything staged for a kind (group files, index lines, recent entries, carried groups), for
a section that failed partway; `keepKind` after it carries the last catalog's rows over.

A group the sync did not fetch again is carried, not written again: `carry(kind, from, to)` says
that the committed catalog's group at index `from` is the new catalog's group at `to`, and
`keepKind(kind)` carries every group of a kind at its own index. Nothing of a carried group is
decoded or copied. The commit leaves its file where it is or renames it to the new index (by
way of a `.keep` name, since two groups may trade places), so the file keeps its time and the
Streaming index, which knows a category it has read by its file's size and time, keeps its copy
of it. Its `search.txt` lines are taken from the committed `search.txt` in one pass, each with
the new index, after the lines of what was put; its Recently added entries are the committed
ones with the new indexes. Two cases read the carried groups' items after all: a `recent.json`
that lists a title of a group that did not come along (titles further down then move up, and
only the items can say which), and a `search.txt` that is missing. The commit moves the group
lists in last, after the item files and `search.txt` they name, so a swap that is cut off never
leaves a list beside files of other indexes. A complete commit (the
default) writes an empty groups list for a kind the sync wrote none for, so a reader takes it as
empty instead of syncing again; an early commit of a sync still fetching (Stalker's channels
before its movies) passes `complete = false` and leaves it missing, which reads as not there yet.
Reads are typed: `meta` (a `Meta`), `groups`, `items`
(a `List<CatalogItem>` of the kind's class), `readMovieInfo`, `readSeriesInfo`, `recent`, the
reads by id below, `forEachIndexLine`, and `decode(sourceId, name, serializer)` for a provider's
own JSON file. Every JSON read decodes straight from the file (`decodeFromStream`), never through
the file's text as one String: for a group file of 1 MB that is 3 MB less to allocate and
collect per read. For a provider that fetches
groups on demand (meta `lazy`): `writeLazyItems` adds one group to the committed catalog and its
index, `updateMeta` changes the meta. `Cache` takes the root `File` in its constructor, so tests
run in a temp directory.

A run of on-demand groups (the whole-list pass writes hundreds) goes through
`lazyWriter(sourceId, kind)`: `put(groupIndex, items)` encodes the group beside its place with no
lock held, then takes the write lock for a rename and an append to `search.txt`, so a reader
waits a millisecond, not a category's encoding. The group is readable at once (its file, its
titles in search and by id). Its count in the groups file and its titles in `recent.json`
follow with the next flush, every 50 groups (`Cache.LAZY_FLUSH`) and at `close()`, so those two
files are decoded and written once per batch instead of once per group: a category's count in
the Movies or Series column can run up to 50 categories behind its titles while the background
pass writes. Each flush reads both files as they are, so another writer's change in between is
kept. They, `meta.json` and the info files are written beside their place and renamed into it
(`replaceText`), so a full disk or a kill never leaves half a group list. `close()` belongs in a `finally`; a run killed between two flushes leaves files without
counts, which the next whole-list pass takes in (`adopt`). `writeLazyItems` is a run of one.

`put` is for a group without items: it adds lines to `search.txt` and takes none away. New items
for groups that have some go through `replaceGroups(sourceId, kind, changed) { groupIndex -> items }`:
one `SyncWriter` commit that carries every other group, so `search.txt`, `ids.idx` and
`recent.json` come out as a first fetch would leave them and only the changed files get a new time.
The groups keep their indexes and the catalog its `syncedAt`. `holdsItems` says beforehand whether
a group holds the very items at hand, encoding them against the file's bytes with nothing decoded.

```kotlin
val run = cache.lazyWriter(sourceId, Kind.MOVIE)
try {
    for ((groupIndex, items) in categories) if (!run.put(groupIndex, items)) return err(ErrorCode.STORAGE)
} finally {
    run.close()
}
```

### In memory (`CacheMemory.kt`)

What screens read again stays decoded in memory: each source's meta, its group lists, Recently
added, info files, and the group files a screen opens through the Catalog worker. `Catalog.items`
(and `channels`, `movies`, `series`) passes `keep = true`; `Cache.items(sourceId, kind,
groupIndex, keep = false)` by itself answers from memory when the list is there but leaves
nothing behind, so a pass over many groups (the Streaming build, the guide's ingest, the
whole-catalog loop of Movies) pushes nothing a screen uses out. A screen that reads a group
through the cache directly and will read it again passes `keep = true`.

- The bound is an estimate of bytes: a value counts for twice its file's size (measured: a
  decoded group holds 1.9 times its JSON), the values are kept in order of use, and the least
  recently used go when the sum passes the bound. The bound is a thirty-second of the app's
  heap, 2 MB at least and 8 MB at most (`Cache.memoryFor`): 6 MB under a heap limit of 192 MB
  (the Android TV emulator's, with 2 GB of memory like a Fire TV Stick 4K Max; the app has
  about 13 MB of heap in use after a walk through every screen). One value may take half of it
  at most, so a category of more than about 7,000 titles (4,500 where the heap is 128 MB) is
  decoded on every open, as before.
- Every writer tells the memory, inside its lock: a commit and `clearSource` drop everything of
  the source, `clearAll` everything, `writeLazyItems` the group, the kind's group list and
  Recently added, and `markWholeEmpty`, `updateMeta`, `writeText` and the info writers the file
  they wrote (a run of on-demand groups, `lazyWriter`, tells it of each group as it is put and
  of the group list and Recently added at each flush). A read takes a stamp before it opens a
  file and what it decoded is kept only when no write ended since, so a reader that raced a
  writer never leaves the older file in memory.
  A value is also kept with its file's size and time and answers only while the file has both
  (two `stat` calls per read from memory, none for a file memory holds nothing of, so a pass
  over every group pays nothing for the layer): a file that vanished reads as not cached, and
  one that something wrote past the cache's writers is read again.
- What a read hands out is shared with every other reader. Lists refuse changes
  (`Collections.unmodifiableList`) and the model classes are immutable: copy before changing
  (`toMutableList()`).
- `Cache.generation(sourceId)` grows each time a catalog file of the source changed (a commit,
  an on-demand group written, the meta or a group list rewritten, the cache cleared; info files
  do not count) and never repeats while the app runs. An Xtream sync that finds the account as
  it was writes no catalog file, so the number stands still through it. What a screen worked out from a catalog
  holds while it stands still. Take the number before reading the catalog, as below, never
  after: one taken after the work may already count a write the work did not see, and the memo
  would then pass for current until the next write:

```kotlin
val generation = cache.generation(sourceId)
if (memo?.generation != generation) memo = Memo(generation, resolveAgain())

// Shared and decoded once while their files stand: ask again instead of holding a copy.
val meta: Meta? = cache.meta(sourceId)
val groups: List<Group>? = cache.groups(sourceId, Kind.MOVIE)
// A category a screen will read again stays in memory; a pass over many groups keeps nothing.
val open: List<CatalogItem>? = cache.items(sourceId, Kind.MOVIE, 4, keep = true)
val passing: List<CatalogItem>? = cache.items(sourceId, Kind.MOVIE, 5)
// A provider's own JSON file, decoded from the stream, never kept.
val shows: List<M3uShow>? = cache.decode(sourceId, "episode-g-0.json", ListSerializer(M3uShow.serializer()))
```

### Reads by id (`CacheIds.kt`)

A handful of titles costs what the handful costs, not what the catalog or their categories
hold: no group file is decoded and `search.txt` is not read from the start.

- `ids.idx` holds one 16-byte record per `search.txt` line (3.8 MB for 240,000 titles): a
  64-bit hash of the line's kind and id, the group index, and how far into its group's lines
  the line stood. Records are grouped by the top bits of the hash behind a table of where each
  bucket starts, so an id is found with two short reads. A sync's commit writes it from the
  staged `search.txt`; a cache that has none (written by an earlier version, or left by a
  build that failed) gets it from the first read by id, with no re-sync. A build reads
  `search.txt` once and sorts a share of the records at a time (spooled to `ids.tmp{n}` by
  hash), so it holds about 1.5 MB at a time whatever the size of the catalog. The index names the `search.txt`
  bytes it covers and a hash of the last 4 KB before that point: lines appended since
  (`writeLazyItems`) are read as a tail of up to 256 KB, and past that, or when the bytes
  before the point are not the ones it was built from, it is built again. It is a catalog file:
  a commit replaces it.
- The item itself is cut out of its group file (`ItemSlices`). The record's place among its
  group's lines says about where the item stands in the file; the bytes `{"id":"<id>"` are
  looked for in 16 KB around that place, then in 256 KB, then in the whole file, and the one
  object found is decoded. `id` is the first key the encoder writes and a quote inside a JSON
  string is always escaped, so those bytes can only be the start of an item. A file in another
  layout is decoded whole instead. A group whose list is in memory answers from the list. An
  id the file does not hold (a saved title the provider dropped) is a look through the whole
  file, so after four of those in one file the file is decoded once and answers the rest of
  the call: saved refs that are gone cost four looks and one decode of their category at
  most, not a look through it each.
- An id listed in several groups comes from the group the caller names when `search.txt` lists
  it there, else from the first group that lists and holds it. `search.txt` has no line for a
  heading row or a nameless item: those are found only in a group the caller names.
- One call opens the index once and each group file once, so ask for everything in one call.
- Favorites and Recently watched are read this way, in Live TV (`Live.loadRefs`) and as the Guide's
  first rows: each saved channel by its id with the group its entry was saved in. No group's list
  is decoded or kept for them. On an on-demand catalog Live TV still fetches a saved channel's
  group when it has no file yet; a provider that has every group is never asked. When an entry
  only moved or left (every return from the player moves one in Recently watched), Live TV puts
  the list it holds in the new order (`LiveList.reordered`) instead of reading it again. Focus
  stays on its channel, or goes to the next one left when that was removed (`LiveList.landing`).

```kotlin
// A source's saved refs, kinds mixed, each with the group its Entry remembers (`g`) or none.
// Answers in the order asked, each with its group index and name; what is gone is left out.
val hits: List<ItemHit> = cache.find(sourceId, listOf(ItemWant(Kind.MOVIE, "812"), ItemWant(Kind.LIVE, "44", groupIndex = 3)))
// The same for ids of one kind without hints (Catalog.itemsByRef).
val shows: List<ItemHit> = cache.findByIds(sourceId, Kind.SERIES, listOf("17", "90"))
// Which groups list an id, ascending, to choose one by a rule of the caller's (the first visible).
val at: Map<String, List<Int>> = cache.locate(sourceId, Kind.MOVIE, listOf("812", "813"))   // {"812": [4, 19]}
// From one known group: a single item, or several by id. Null or absent when that group does not hold it.
val movie: CatalogItem? = cache.item(sourceId, Kind.MOVIE, 19, "812")
val some: Map<String, CatalogItem> = cache.itemsById(sourceId, Kind.LIVE, 3, listOf("44", "45"))
// Off the main thread through the worker.
val out: Outcome<List<ItemHit>> = app.catalog.itemsByRefs(sourceId, wanted)
```

What Streaming needs from the cache:

- `Group.raw` is the category name as the provider sent it, kept only when `cleanLabel` changed
  it. `putGroups` writes it for every kind and provider, and every copy of a group keeps it
  (`writeLazyItems`, an Xtream re-sync). Streaming reads `raw ?: name`, because cleaning drops the
  superscript and small-capital marks that name Dolby Vision, 3840P or even the service; parental
  and hidden keys keep using the cleaned `name`. A groups file written before has no `raw`, so the
  marks come back from each source's next sync.
- `Group.wholeEmpty` says the whole-list pass listed no title for an on-demand group. It is a flag,
  not an empty items file, so opening the group still asks the provider. `markWholeEmpty` sets it
  (one rewrite of the groups file, under the write lock), `writeLazyItems` and a `lazyWriter`
  flush clear it, and an Xtream re-sync carries it to the group's new position. Streaming reads
  a lazy group's state from it: an items file means titles, no file and `wholeEmpty` means
  empty, no file otherwise means not fetched yet.
- `Meta.matchedIndexed` is the Categories language the relay source's service categories were
  fetched in (see the background index below). An Xtream sync carries it over like `wholeIndexed`.
- `underReadLock(block)` runs one file operation of the Streaming index under the cache's read
  lock, so `clearSource` and `clearAll` never land inside it. It is held for one operation, never
  across a group, so Clear cache does not wait for a build.
- The Streaming index's own files live beside the catalog: `{sourceId}/svc-part/` per source and
  `~services/` at the root (see Streaming, The index). A sync's commit leaves them alone;
  `clearSource` removes a source's part with its folder, and `clearAll` removes both.

## Store (`core/Store.kt`)

User state in `<filesDir>/store/{section}.json`, loaded once, kept in memory, and encoded and
written atomically (temp file, then rename) on a writer thread: a setter changes memory, leaves
the section's new state for the writer and returns, and the changes made to a section while its
write waits go out as one write (a full watched list is 150 KB of JSON, which no longer lands on
the main thread with each mark). The writer never takes the store's lock, so no setter or
reader waits for it. Every section but history and positions, which are written while something
plays, is synced to the device before the rename. A file that does not read back at start is
renamed (`favorites.json.bad1`, then `.bad2`) and its section starts empty, so the next change does
not write over it; nothing reads such a file again, and Reset deletes it.
Sections and caps: sources (20),
settings, favorites (1,000), history (live, 50), positions (300), mylist (500), watched (5,000),
locks (500), hidden (1,000). A full list drops its oldest entry, except `locks` and `sources`,
which refuse. Entries are `Entry` with the Roku shape (`r` ref, `n` name, `t` unix seconds, `p`
and `d` position and duration, `g` the group index, and the episode keys `s`, `e`). The function
set is the Roku `st_*` set as methods (`sources()`, `saveSource`, `updateSource(id) {
it.copy(...) }`, `deleteSource`, `toggleFavorite(ref, name, g)`, `addHistory`, `setPosition(ref,
name, position, duration, s, e)`, `continueWatching`, `toggleMyList`, `setWatchedMany`,
`setLocked`, `setHidden`, `list`, `keys`, `watched`, `watchedSet`, ...). `list`, `keys`,
`watched` and `watchedSet` hand out one view of a section, copied by the first read after a
write and shared by every reader until the next write to that section, so asking once per row
or per group costs nothing; a view refuses changes and never changes under its reader. Single
tests (`isWatched`, `isFavorite`, `listHas`, `isHidden`, `position`) are lookups in the store's
own maps. Settings are JSON values: `setting(key)`, the
typed reads `str`, `bool`, `int`, and `setSetting(key, value)`. `Store.changes` is a
`StateFlow<StoreChange>` (`section`, `stamp`) screens collect to redraw; `Store.sourcesChanged`
is a `StateFlow<Int>`. `updateSource(id, quiet = true) { ... }` saves a change neither of the two
announces: the worker uses it for the time of a sync that found nothing new (Catalog worker), so
a source's `lastSync` can be newer than what a screen last read. Settings defaults are the Roku `st_defaultSettings` keys. The constructor
reads the files, so the Store is built off the main thread; every method after that works in
memory and is safe from any thread. `Store(dir, async = false)` writes before a setter returns,
for tests.

```kotlin
// Many rows decided at once: ask for the view once (or once per row, it is the same object).
val hidden: Set<String> = store.keys(Store.HIDDEN)
val seen: Set<String> = store.watchedSet()            // `ref in seen` per card
val resume: List<Entry> = store.newestFirst(Store.POSITIONS)
// One row: no view needed.
if (store.isWatched(ref)) { /* tick */ }
```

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
| `refresh(sourceId)` | the person's own Refresh: a forced `sync` after marking every whole list as due (`Meta.wholeAt` 0), so the background index asks for them right after it |
| `itemsAgain(sourceId, kind, groupIndex)` | for a screen that shows an on-demand group from the cache: asks for the category again when neither its file nor its kind's whole list is from the last 12 hours, and answers how many items it has when they changed. Queued `polite`, so a whole list on its way is not cancelled for it; an empty answer, or one that lost over half of the category, changes nothing. Movies, Series and Live TV run it through `App.behindTheScreen` and read the group again on a change |
| `groups(sourceId, kind)` | groups with `index`, names cleaned, other languages left out per the `groupLanguage` setting; a missing groups file syncs once, and a kind still without one after that answers an empty list until the next sync. The answer for a group list is worked out once and shared until the groups file or the setting changes (the last twelve lists are kept); it refuses changes |
| `items(sourceId, kind, groupIndex, yields)` | the group's items; `channels`, `movies`, `series` are the typed forms. A background fetch passes `yields = true`: any other provider call that waits or arrives cancels it (it answers `cancelled`, the request is aborted, nothing is written). The list stays in the cache's memory while it fits (Cache, In memory), so a second open decodes nothing; it is shared and refuses changes |
| `itemsByRef(sourceId, kind, ids)` | `ItemHit`s in the order asked, through `ids.idx` and single items of the group files (Cache, Reads by id) |
| `itemsByRefs(sourceId, wanted)` | the same for a source's refs of every kind in one call, each `ItemWant(kind, id, groupIndex?)` with the group index its saved entry remembers |
| `recent(sourceId)` | the newest movies and series (`recent.json`) |
| `movieInfo`, `seriesInfo` (`polite`) | `polite = true` (a featured title's details) queues behind a yielding fetch instead of cancelling it, and counts as no one waiting. Details are cached after the first answer (M3U series info rebuilt each time); Xtream series details carry the series' name and poster, marked `SeriesInfo.v = 1`, and a file cached before reads `v = 0` and is asked for again inside the provider queue: a new answer replaces it, a panel that no longer has the series (`notFound`) gets the old details marked so they are asked once only, and any other error serves the old details as they are |
| `seriesInfoAgain(sourceId, id)` | for a series page that already shows the kept details: asks an Xtream panel again when they are over 12 hours old (the file's time) and answers the new ones when they differ, else nothing. The kept ones stand after a failure and after an answer without episodes. The page runs it through `App.behindTheScreen`, which does not start it while something plays and stops it when something starts. Only the page asks: Home reads the kept details of every resume card, and an age rule in `seriesInfoOutdated` would cost a request per card |
| `streamUrl(sourceId, kind, item, start?, duration?)` | `StreamAddress(url, format, headers)` |
| `account(sourceId)` | `Account?` |
| `shortEpg(sourceId, channel)` | the provider's own listing, for the guide |
| `relayStart(sourceId, kind, item, ss, mode)`, `relayLive(sourceId, channel)`, `relayPing(sourceId, sid)`, `relayStop(sourceId, sid)` | a `RelayStream`, or nothing; see Playback |
| `search(query, limit)` | `ItemHit`s from the `SearchEngine`; for the relay's source, from the relay (below) |
| `indexWhole(sourceId, kind)` | the background index's whole-list pass (below): how many categories it wrote; `cancelled` when it gave way |
| `forget(sourceId)` | removes a deleted source's cache |
| `clearAll()` | removes every source's cache (Clear cache, Reset); `Catalog.cleared` (a `StateFlow`) goes up once the files are gone |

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

After a successful sync the worker stores `lastSync` and `counts` on the source. A sync that
wrote no catalog file (`Cache.generation` stands where it stood) and answers the counts the
source has changed nothing a screen shows: only its time is new, and that is saved with
`Store.updateSource(id, quiet = true)`, which moves neither `changes` nor `sourcesChanged`, so
no list loads again and the Streaming index has nothing to build. The Sources screen reads its
"Updated" line again when `syncProgress` says a sync ended. Ten seconds
after start-up and every hour while the app is in front, sources older than 12 hours sync in the
background (`App.refreshStale`, run by the shell); no new round starts while the app is away. The
first round waits those ten seconds so the first screen loads and comes to rest without a sync
beside it; Home still syncs a source that has no catalog at once.

An M3U sync (`M3u.kt`, `M3uParser.kt`) is one download into a work folder inside the source's
cache folder (`m3u-work/`, removed when the sync ends) and then an import of that file. It first
takes the SHA-256 of the file's bytes (`M3u.fileDigest`) and asks `M3u.unchanged`: when the
side file `m3u-import.json` (an `M3uStamp`) names that digest, this importer
(`M3u.IMPORT_VERSION`, raised whenever a rule of the import, or what the cache writes for an
item, changes what a playlist becomes), this year
(title years are read against it) and the `syncedAt` of the catalog in the cache, and every
group list, group file, episode file and `search.txt` of that catalog is still there and they
come to the size in bytes the stamp holds (`M3u.catalogBytes`: a file that went missing or was
cut short, as a power cut can leave one, is written again by an import), the sync answers the
catalog's counts and writes nothing: no file changes, `Cache.generation` stands still, the
Streaming index finds its part current and builds nothing, and the counts are the ones the
source has. That is the refresh of most days, and it costs the download and one read of the
file for the digest. The generation and the counts are what the worker goes by to save the time
of a sync without telling the screens (above), so no list loads again after such a refresh; the
lists used to, every 12 hours, after a rewrite of the whole catalog. The playlist's guide
address is still looked after as an import does, and a guide address that changed is a change
the screens hear of. Any other playlist is imported whole: `M3uLines` cuts the file into lines (a line
that lies whole in one read is decoded where it is), `M3uParser` reads each `#EXTINF` line by
hand, a character at a time, and `M3uBuilder` sorts the entries into kinds and groups. An entry
waits as a row (numbers and text with their lengths, no JSON) in its group's part of the spool
(`M3uSpool`: what waits is written out whenever it comes to 4 MB, every part's rows one after
another at the end of one work file, so memory holds that much and never the playlist, and a
playlist of a few thousand entries makes no work file). At the end the catalog is written group by group
through the `SyncWriter`: a group's rows are read back into its channels or movies, the episodes
of a series group are sorted into their shows, and one group's items are in memory at a time.
Episode markers, the year of a movie title and
the language prefixes of a title are read by hand too; `M3u.titleBase`, asked once per show, asks
a pattern only of a title holding what a match of it needs. `M3uReference.kt` in the tests is
the import as it was before all of that (a pattern for every part of a line and a title, every
item decoded and encoded again), and `M3uEquivalenceTest` holds the import to the same entries,
markers, years and titles and to the same catalog files byte for byte.

Search matching and ranking (`Search.kt`, home): the worker exposes it as `search(query, limit)`
by calling its `SearchEngine`, `search(query, sources, limit, cache, keep)`, where
`keep(ref, groupName)` refuses what parental controls and the Categories setting hide.

The keys on the screen are letters, digits and space, so a word of the query may run over the
punctuation inside a name: `greys` finds Grey's Anatomy, `spiderman` Spider-Man, `swat` S.W.A.T.,
`911` 9-1-1 (`CatalogSearch.joined`; the punctuation is still a space too, so `brien` finds
O'Brien). These rank below every name whose words start with the query's, so they never push one
out of the results. So that two words that happen to stand together do not answer short texts, a
joined word of up to three letters must be all of the run (`ent` is not `EN-The Ring`), and over a
space it takes four letters that end where a word ends (`starwars`), or five anywhere when no name
starts with the text. Nothing about this is in `search.txt`: names are written as they are and
folded as they are read, so an index of an earlier version needs no rebuild.

A search goes in three steps:

- Reading. Every source's `search.txt` is read as bytes, the files laid end to end and cut into
  shares of 256 KB or more, one thread each: the caller's and up to two of the search's own
  pool, so three at most and one core left to the screen. A share starts at the first line that
  begins in it, and the shares' matches are joined in file order, so equal ranks still go by
  catalog order. A name of plain ASCII that does not hold the query's longest word, joined words
  included, is left after one pass over its bytes; every other name is folded and scored.
- The next letter. The lines whose name holds every word of the query, inside a word or from the
  start of one on over what follows it, are all a longer query can match. They are kept as the
  index holds them, their bytes and places within
  1 MB (`KEPT_BYTES`); a query that matches more keeps none. A query that can only match among
  the kept lines (each word of the last query begins one of its words: a letter more, a word
  more) is asked of them and reads no file, as long as no source's index changed
  (`Cache.generation` and the size and time of `search.txt`, taken before the read). Anything
  else reads the files again: a letter taken back, another list of sources, a category the
  background index wrote.
- Results. The best lines of each kind are read again by offset and `keep` is asked; only the
  lines that may be shown, as many as the limit still misses, have their items read, in one
  `Cache.find` per source for the three kinds together, each item cut out of the group its
  line names (Cache, Reads by id). A line whose group no longer holds its item is skipped and
  the next best lines are asked in another round. The items of the last results (256) stay at
  hand by ref and group for as long as their source's generation stands, so a letter more reads
  only the titles it brings.

A search whose caller was cancelled stops: its threads look every 4,096 lines, the result step
before each read. Measured on the benchmark library (170,000 lines in 7.4 MB of `search.txt`,
desktop JVM): three letters answer in 10 ms where reading on one thread and decoding
every result's category took 46 ms, and the fourth letter after them in 2 ms instead of 39.
The answers are those of that earlier search, hit for hit and in the same order, with the joined
words after them (or before them, where names only hold the text inside a word): it is kept in
the test sources (`SearchBefore.kt`) and `SearchTest` asks both the same texts on a generated
library, typed letter by letter, taken back and unrelated, with the files cut in one, three and
many shares. One case can differ: a group file that holds the same id twice answers with the
copy a read by id finds (the one nearest the line's place, or the first of a list in memory),
where the decoded group gave the last.

The Search screen searches a letter chosen on its own keys at once: a letter on the remote takes
300 to 600 ms, so its results are up before the next is chosen. Letters that can come faster (a
paired keyboard, a held Delete) wait 150 ms (`TYPING_WAIT_MS`) and start one search for the text
they end on. A letter typed while a search runs drops it at once.

An Xtream sync is the account check and the three category lists: four requests, whatever
the size of the account (a kind the panel has no categories for costs one more, its whole
list). Nothing is written before the answers are in. When they describe the catalog on disk
(the same categories in the same order under the same provider names, compared as the group
lists a sync would write, `Cache.indexed`; a kind the panel did not answer for counts as
unchanged, since it keeps its rows either way) and that catalog still has its `search.txt` and
`recent.json`, the sync ends there: no file is written, not
even `meta.json`, so `syncedAt`, `wholeIndexed`, `seriesIndexed` and `liveIndexed` stand, the
Streaming index finds its fingerprint as it was, and the worker saves the source's time
without telling the screens (above). That is the sync of most days. Two things can still
move: the counts, when the background index has filled categories since the last sync, and
`liveIndexed` (below); then `meta.json` alone is written, once. `xt-meta.json` is written only
when the server's clock offset or the
output formats changed. When the categories did change, the ones kept keep their items as files
(`SyncWriter.carry`, see Cache): a kept category costs a rename at most, not a decode and an
encode of its titles. The new meta carries `matchedIndexed` over, `wholeIndexed` for each kind
whose categories all have their titles or are marked empty (`wholeStands`), and
`liveIndexed` and `seriesIndexed` for a kind whose categories are as they were, whose category
pass then has nothing to come back for; a kind with a category added, removed, moved or renamed
gets its pass again. `liveIndexed` has no language on its record as `seriesIndexed` has, so it
is carried only while every live category the Categories setting shows has its file
(`liveFetched`): a sync that finds one without (its request failed three times, or the setting
shows it only since the pass) takes the record back, and the live pass asks for those
categories after it. The live count stands meanwhile.

A kind leaves `wholeIndexed`, so that its whole list is asked for again, when a sync finds
categories without titles that the list was not found empty for: the panel numbered its
categories anew, listed none for a day, or added one, or the group list on disk did not read.
One movie category is enough, since movies have no category pass; up to ten series or live ones
are left to theirs. An item file of no bytes counts as none (`hasItems`), so a category a power
cut emptied is fetched again after the next sync.

Requests per sync: a first sync 4 and a re-sync 4, as before (one more for each kind the panel
has no categories for). What changed is what follows a re-sync. It used to drop `seriesIndexed`
and `liveIndexed`, so both category passes ran again after every sync: they found nearly every
category on disk and asked only for the shown ones whose fetch had failed before. Now a pass
runs again only for a kind whose categories changed or that has such a category left: a series
round that could not finish was never recorded, so it still gets its next round after the
sync, and a live category without its file brings the live pass back as above. The requests
that follow a sync are the ones that followed it before.

Search knows nothing of a category nobody opened.
`XtreamIndexer` (providers) fetches the rest in the background. First the whole lists, live,
then series, then movies, unlike the Roku (which can't hold them and has the relay):
`Catalog.indexWhole` asks for the kind's whole list in one request (a large account's movie and
series lists are 75 MB each, with hundreds of categories; its live list is 5 to 15 MB) and saves
it to `xt-whole-{kind}.json` (`.tmp` until it is whole). It reads the list a row at a time,
builds each row's item once and appends the item's JSON to the spill file of each of its
categories (`xt-spill-{kind}/{groupIndex}`, rows held in memory up to
about 4 MB between appends), then writes the categories without items as one run
(`Cache.lazyWriter`), so search, browsing and Recently added see every title; one the list holds
nothing for stays unfetched. Meta `wholeIndexed` records the kinds
done, and an Xtream sync carries it over with the categories it keeps. The relay's source skips
this: the relay searches it, and its categories are brought up to date as they are opened. Measured on the 51k-series, 187k-movie account (desktop JVM, before rows were parsed once):
10 s and 14 s, under 15 MB of heap, 58 MB of cache.

A sync asks for category names only, so new titles in a category that has its items come from
the same lists, gone through again once a day. `Meta.wholeAt` holds when each kind's list was
last gone through; 20 hours later (`LIST_AGE_MS`, short of a day so that one evening may start
earlier than the last) it is due, after 20 s of idle time, and at once (3 s) after a Refresh. Each
category that has items is compared with the list's rows, one category in memory at a time, and
those that differ go into one `Cache.replaceGroups` at the end: Streaming then finds the other
files' times as they were and makes only the changed categories' copies again. The screens hear
of it once, when no list of the source is left to ask for (`listsDone`, `sourcesChanged`).

What the list no longer has goes, but only on the word of a list as full as the catalog:

- A list that holds no title is a failed pass. After three failures the kind is left alone for a
  day, across starts too.
- A list with over a tenth fewer titles than the categories hold (and more than ten), or with a round
  thousand of rows (what a cap looks like), takes nothing away: new titles come in, and those the
  list lacks stay behind them. The kind goes into `Meta.wholeUnsure`, so its age is not counted as
  fresh and an opened category is asked for again.
- When a full list would empty a category or take over half of it (`looksCut`), or a list that is
  not full has fewer titles for one, the category is asked for by itself, 20 at most per pass
  (`confirm`), and its own answer counts. It loses nothing when that fails, is empty where the list
  was not, or is itself cut down with no full list saying the same. A provider that really dropped
  a large part is followed this way within some rounds.

So a list that lost up to a tenth without being a round number is believed. `Source.titlesAt` is
the age of the oldest of the three lists once all came in in full, and the Sources screen goes by it for
an Xtream source (`Sources.updatedText`); `lastSync` is when the categories were looked at. The
toast after a sync says so too (`syncDoneText`).

Live channels come in the same way since the live list is one of the whole lists: one request
where there was one per live category, each 20 s of idle time apart (150 categories took 151 s
on the emulator and as many requests). It fills the live categories the Categories setting
shows, which are the ones the category pass fetched: the guide keeps listings for every channel
on disk (`EpgService.beginIngest`), and would read and keep them for the hidden categories'
channels too. A hidden category is fetched when it is opened, as before. Movie and series
lists fill every category, as they always did. A channel's number needs care there. Panels number the
rows of an answer 1, 2, 3 as they write it, so `num` is a channel's place in the whole list in
one answer and its place in its category in the other, and Live TV and the guide show it. When
every channel of the whole list has its place as its `num`, the numbers are taken for such a
counter and each becomes the channel's place in its category, which is what the category's own
answer gives. Otherwise they are the panel's own and all stay.

The pass queues behind the provider mutex like any provider call but gives way: a provider
call that is waiting or arrives while it runs cancels it (it answers `cancelled`), and the
indexer cancels it when a stream starts, the player opens or the app goes away. It is taken up
5 s later (30 s from the second time on) where it stood:

- A list that came in whole is kept and is not asked for again: giving way costs the provider
  nothing. It is asked for again only when it is over a day old, when a sync has written the
  catalog since it came in (it is older than `syncedAt`: a category that sync brought is not in
  it, and sorting it would mark the category as holding nothing, for good) or when it does not
  read as JSON (a download cut short by a power cut), and a download that was itself
  interrupted starts over. A sync that wrote nothing leaves `syncedAt`, and so the list.
- The rows already in the spill files are passed over without being parsed (the scanner only
  matches their brackets), and the sorting goes on behind them. This holds within one run of
  the app and for the same categories: where the pass stood is kept in memory, by spill folder,
  with the list's size and time and a hash of the category ids in order and of which of them
  the pass fills (for live, those the setting shows). After a restart, or once the
  Categories setting has changed the categories to fill, the kept list is sorted again from
  its first row: a category that joined halfway would get the rest of the list and lack the
  rows passed over. A sync that changed them (a renamed live category that is shown only since
  counts) has the list asked for again, as above.
- A category the pass is through with is passed over (after a restart it is compared once more);
  the list is deleted once it is sorted, the spill folder once every category is through.

A pass that fails (the list is not JSON or holds no title at all, the storage is full) deletes
all three and starts clean. A pass that starts clean also removes `xt-spill/`, the one folder the version before
sorted every kind into, which a pass of that version left behind when it was killed. After
three failures a kind is left to the category passes for a day or until the app restarts, and at once when the
panel refuses the list (401, 403) while the account itself is fine: the pass asks for the account
then, and only a refused account stops the source. A
source deleted or a cache cleared takes the files along with the folder. Then one category at
a time through `Catalog.items` (so each fetch waits its turn in the provider queue): the series
and then the live channels of the shown categories their whole list left out. For live that is
the categories the list had nothing for (each is asked once and then has its file, empty or
not), and every shown category when the panel refused the whole list three times. `App` starts
one indexer for the app's lifetime on an IO thread once the graph is ready, with an idle gate:
a fetch starts only after the plan's idle time (3 s for the whole lists and series, 20 s for a
live category and the daily round of the lists) with no stream loaded or waiting for its retry,
the player closed and the app in front (`PlayerEngine.streaming`, `awaited`, `App.playerOpen`,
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

The relay's source has no whole-list pass, but Streaming builds only from categories on disk, so
after that source's series pass the indexer runs a matched plan (`Plan.matched`): the movie
categories that name a streaming service and that Streaming shows under the Categories setting
(`StreamingGroups.matched` and `shown`), in list order, then the service series categories Streaming
shows but the series pass left out (its English rule hides `VIAPLAY SERIES`). `matchedOrder` cuts
that list to `MATCHED_MAX` (40) before it skips categories already fetched, so a round never asks
for more than 40 per source and language. It fetches one category at a time through
`items(yields = true)`, after 5 s idle and only while no sync runs, so it waits its turn in the one
provider queue and gives way to anything else: any other provider call cancels it, and so does the
app stopping being idle (checked every tick). A fetch that gave way is no failure and asks the same
category again, after 5 s, then 30 s, then every 120 s while it keeps giving way (`GIVE_WAY_WAITS`);
a category that comes in, is skipped or turns up cached starts the next at 5 s. Any other error
waits 30 s and tries again, and after three failures skips the category. A round that fetched
everything records `matchedIndexed` in the meta, so the pass runs once per Categories language;
changing the language starts another round that asks only for categories without a file. `revision`
goes up after the first category, every fifth and at the end of a round.

After a refusal or a round that could not finish:

- `AUTH` or `EXPIRED` from any pass puts the source in `stopped`: nothing in the background asks
  it anything until its next sync ends (a panel that refuses may count each try against the
  account), and planning moves on to the next source at once.
- A matched round that skipped a category is not recorded. `matchedGaveUp` remembers it per
  source and language, the source moves on to its live pass, and the source's next sync allows one
  more round.
- A series round that skipped a category is not recorded either; `seriesGaveUp` remembers it until
  the source's next sync ends. On the relay's source the matched pass and live then follow instead
  of asking the failing category again at every replan. Any other source is skipped until the next
  replan, as before Streaming.

`willFill(sourceId)` answers, from any thread, whether a background pass may still fill a
source's categories: a saved Xtream on-demand source, not stopped, with a movie or series list
still to come (not the relay's source, and not failed three times; the live list fills no
category Streaming shows), or its series pass not done in the current
language and not given up, or (relay source only) its matched pass not done and not given up.
Streaming shows a category not fetched yet as loading while this is true, and as empty after.

## Movies and Series (`core/Vod.kt`, `ui/vod/`)

A browse tab has the title focus is on at the top, over its own picture (what the list already
holds: title, year, rating; nothing is asked for it), the categories as a row of chips, and a wall
of posters seven to a line. A poster carries no caption. The row with focus comes to the top of the
wall, as in Live TV's (`rememberRowAtTop`), so there is never a half row above it. A title's page is
its picture over the whole screen (a series' over the upper part) with the words and buttons at its
foot; a series has its seasons as chips and its episodes as a row of stills under that. Opened from
a service it keeps the service's look and its own layout, the poster beside the words.

`VodViews` builds the poster grid off the main thread from the catalog files: parental filter,
the category, Hide watched, the decade and the sort (`Vod.buildView`). It asks no provider; an
on-demand category comes from `Catalog.items` first. One per browse screen. What an open costs:

- A provider category is one group file, kept in the cache's memory while it fits (`keep = true`).
  The worker also keeps the items of the category on screen, with `Cache.generation` as it was
  before they were read, so a sort, a decade, Hide watched or a marks refresh decodes nothing,
  also for a category too large for the cache's memory. It is one category at most (the one
  whose titles the grid shows anyway) and 20,000 items at most, about 8 MB: a decade or Hide
  watched can leave the grid a fraction of the category, and a larger one is read again on each
  open rather than held for that. A special category or `reset()` lets it go.
  `VodViews.holds(sourceId, kind, groupIndex)` says the screen need not ask the Catalog, and
  `VodOpen.itemsAt` carries the generation the screen read before it did.
- Continue watching and My List are read by id (Cache, Reads by id): `Cache.locate` says which
  groups list each saved id, one `Cache.find` reads every title from the first group of the
  screen's list that lists it, and a title that group no longer holds or hides is asked of the
  next groups that list it (`Cache.itemsById`), in the list's order. That is the group a walk
  through every group file in the list's order would show it from, at the cost of the titles
  saved, not of the catalog. A title `search.txt` has no line for (no name, a heading row) is
  not found. On an Xtream source Continue watching still rebuilds what no group file holds from
  the saved position and the cached details.
- All and Recently added (sources that are not on demand) read every group file of the kind and
  keep the titles while the screen lives and the catalog and the list of groups stand. The files
  are decoded on up to three threads (the cores but one), at most that many groups ahead of the
  thread that filters and merges them in the list's order, so the result is that of reading them
  one after the other. This still holds the whole kind in memory while the screen is open; an
  `OutOfMemoryError` there lets go of what was read and answers an error.
- `reset()` (a source synced or changed) does not take the worker's lock, so the main thread
  never waits for an open in flight. That open then keeps nothing of what it read, neither the
  catalog nor its category: it may have read the files from before the sync, and the sync time
  in the catalog's key counts seconds, which two commits of one sync can share.
- An open that was cancelled while it waited for the one before it reads nothing (`titles`
  looks at the thread's interrupt first), so a walk along the chips does not decode, one after
  the other, each category it passed.
- `Vod.marks` takes the Store's shared watched set (`watchedSet`). A sort by date added (the
  default, and what All opens with) lowercases a name only when two titles tie on the date; by
  name, year or rating every name is lowercased first, as most titles tie there.

Walking the category chips opens the category focus rests on (`VodBrowseModel.onCategoryFocused`,
`Vod.categoryRest`). The rest is 100 ms for a category the cache holds: a provider category with
a file, Continue watching, My List, and All or Recently added once the whole catalog is held. It
is 300 ms for one that costs more than a read: an on-demand category nobody fetched yet (its
`count` is below 0 and the screen has not fetched it since it read the groups), which is a
request to the provider, so a walk along the chips asks for the category it stops on and not for
each one passed; and All or Recently added before the catalog is held, which read every group
file. The rest counts from the last key down, not from the focus change, and a held key repeats
every 50 ms, so nothing opens while a key is held, also when the main thread handles a repeat
late. Select opens at once.

The posters of the category before stay up while the next one is read, 150 ms at most
(`OLD_POSTERS_MS`, counted from the first step when several follow each other), so the grid does not
go empty for the few milliseconds a cached category takes; one that takes longer shows the spinner
from then on. The same goes for a sort or a filter. Meanwhile `viewReady` is false and nothing acts
on the old titles: Select and Play do nothing, Down stays on the chips, Menu opens without a title.
The new view starts at its first poster (`gridToStart`). There is one grid for all of them, and the
first 21 titles of a view are keyed by their place instead of their id (`Vod.gridSlots`), so a step
fills the cells on screen again instead of making new ones. Each title keeps its key until the next
view, which is what lets a reload follow it.

Titles that replace a grid in place (a reload, a sync, marks) leave the person where they were:
the poster last focused is followed to its new place (`Vod.gridPlace`), and Compose keeps the first
poster in view by its id. A grid nobody has moved in (focus elsewhere, on its first poster, at its
top) goes back to its first poster instead (`gridToStart`), or six newer titles would push
themselves out of view above it.

A tab opened again shows what it was left on. When the screen leaves, the model keeps (`VodKept`,
one per kind, for as long as the app runs) the source, the category and the decade, and, when
the grid had between 1 and 5,000 titles (`KEPT_MAX`, about 2 MB at most and mostly titles the
cache's memory holds too), the grid itself with its groups, chips, marks, the focused poster and
the first poster in view. `VodBrowseModel.restore` runs while the screen is first composed, so
the first frame draws that grid, scrolled where it stood. Focus goes where it was (the poster,
or the category) unless the tab bar holds it, which is how a tab is usually opened: Down from
the bar then lands on the active category, as on any visit, and Down from there on the poster
that had focus. Two checks decide what follows, both against the `VodBasis` the kept titles were
read under (`titlesAt`): the one taken before the groups were read that their view was asked
with. While a reload's view is on its way that is the older one, so a screen left in that moment
does not pass its old titles off as read under the new basis:

- The kept grid is shown only if the parental rules still decide by the same things (controls
  on, the mode, auto-lock, the session's unlock, the hidden and the locked keys) and the cache
  was not cleared since (`Catalog.cleared`). Otherwise the tab loads as on its first visit, on
  the kept category: a title hidden or locked since never shows for a moment, and after Clear
  cache the tab says that it syncs.
- Nothing is read when the whole basis stands: the Store's write stamp (marks, settings, sources,
  locks), `sourcesChanged`, and `Cache.generation` of the source. When any of it moved, the
  kept grid stays on screen while groups, marks and the view are read again behind it and
  replace it in place, as after a sync.

A grid that was empty, larger than `KEPT_MAX` (All of a large playlist) or still loading is not
kept: the tab then opens on the kept category and loads it. A source that is gone drops
everything kept, and the tab opens on its default category. Movies and Series share one choice of
source (`vodSource`), so a tab kept on another source than the one picked since, on the other tab,
opens on the picked one's default category.

On the series page the index of the focused episode changes with every Left and Right, so only
the plot line under the row reads it while composing (`EpisodePlot`); the page reads it when a
key asks (Menu, Down from the seasons).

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
`nowNext` call fetches at most 12 listings (`fetchMax`), those of channels with a guide id
(`epgId`) first, and leaves the channels past that out of its answer.

Live TV and the player's channel list fill their now and next lines row by row (`LiveGuide` in
`core/Live.kt`), for the focused row, four above it and twelve below (ten in the player). It marks
the rows it asks, so they are not asked twice; a marked row keeps the programmes known before, and
in Live TV one without any says that its guide is loading. A channel is not asked again for 10
minutes (or until its programme ends) once it was answered or the guide failed.

- What the guide holds (XMLTV, a cached listing) is read with `fetch = false` as soon as a list
  opens, the screen comes back or the 30 s tick runs, and 80 ms after focus stops on a row. The
  rows are read six at a time, the focused row and its neighbours first, and each part is shown
  when it is read.
- A row left out of that answer needs the provider. Those rows are fetched one request at a time
  and each line is shown with its own answer. The focused row is first, then the rows whose
  channel has a guide id, then those without one, each the nearest to the focused row first (the
  row below before the row above). A channel without a guide id costs two requests at an Xtream
  panel, which mostly has nothing for it, so it waits for the others; it is not skipped, as a
  panel may have a listing for it all the same (`Live.fetchOrder`, the Guide's rows too).
- The provider is asked nothing until the rows have stood still for 350 ms (`LiveGuide.REST_MS`:
  after a focus move, a list opening, the screen coming back, a preview's address answered), so a
  held key fetches nothing for the rows it passes.
- A focus move does not stop the request in flight when its row is still among the seventeen; the
  next request starts from where focus is then. Once focus stops, a request for a row that is no
  longer among them is cancelled, and waiting rows that left are unmarked, to be asked again when
  they come back.
- Covering the screen, opening another group or source, closing the player's channel list and
  asking for a stream's address stop all of it and unmark the waiting rows at once.
- When a guide download ends (`EpgService.progress`), every row counts as old and is asked again
  (`LiveGuide.renew`). The player's channel list does neither this nor the 30 s tick.

Walking the group chips of Live TV or the Guide opens the group focus rests on, as Movies does
(`Live.restOnGroup`): after 100 ms when that costs a read of the cache (`Live.groupHeld`: the
group has its file; for Live TV's Favorites and Recently watched, so has every group a channel was
saved from), else after 300 ms in Live TV and 400 ms in the Guide, since the group is fetched from
the provider. A held key repeats every 50 ms, so it opens nothing on the way. A group opened early
asks the provider for nothing sooner than before: its listings, and the look for a newer version
of an old on-demand group, wait until focus has had the long rest too.

XMLTV is streamed and parsed in chunks; it never holds a whole feed in memory. The parser reads the
file's bytes where they lie in its buffer (the text is taken as UTF-8): a programme of a channel
that is not kept, or outside the kept days, makes no object, and a kept one its title and
description. A channel or programme element with no end within 1 MB is passed over, so a tag that
never closes cannot make the buffer hold the rest of the file. While a file is parsed the ingest's
thread runs at the lowest priority, so it gives way to drawing and playback; it holds no lock a
screen waits for meanwhile.

What `range` and `nowNext` read is held in memory, stored guide channels and provider listings
alike: the lists used last, up to 8 MB by an estimate of what their programmes weigh that counts two
bytes a character (`EpgService.MEM_BYTES`; plain text takes about half), the ones used longest ago
let go first. A provider listing in memory still answers only while its file exists and it is fresh.
After every `range` and `nowNext` the service looks whether the source's guide is due for an ingest;
an answer of "not yet" holds for a minute (`Epg.INGEST_CHECK_EVERY`), so the catalog's files are not
read again for every row.

An XMLTV ingest keeps the programmes from now - 1 day to now + 3 days of the channels in the loaded
live groups of the cached catalog (matched by `epgId`, else by name key), written in batches of
8,000 programmes. With no catalog yet, or an on-demand (Xtream) catalog with no group loaded, there
is nothing to match: the ingest is skipped, not failed, and the next ask tries again. A guide kept
while an on-demand catalog had groups not loaded is `partial`: a channel it does not hold falls back
to its provider listing. A guide is downloaded again after 12 hours or when the source's guide
addresses change, and on an on-demand catalog also, no sooner than an hour after it was kept, once
more live channels are loaded than it was kept with (a partial one also once every live group is
loaded).

Each download is kept as a new generation folder named in `index.json`, holding one file,
`guide.bin`: blocks, each the offset of the same channel's block before it (8 bytes, -1 for the
first), the length of its lines (4 bytes) and the lines (`start TAB stop TAB title TAB desc`,
UTF-8). `index.json` names for every guide channel where its last block starts, so a channel is
read by following its blocks back; a guide sorted by channel gives a channel one block or two,
one sorted by time a block per batch. Committing a generation writes `index.json`, then moves
readers to the new index, and only then deletes the older generations. A read that loses its
file to that delete reads the new generation for the rest of its channels, that one included,
rather than answering "no guide". When the file that can't be read is the current generation's (a
power cut before its bytes reached the disk), the source counts as having no guide, so it is
downloaded again at once. A generation with a write to `guide.bin` that failed is not
committed, even when another of the guide's addresses was read whole: after a failed write no
block is sure to lie where the index would say, so the ingest fails and the guide before it
stays. An index of another `format` (before `guide.bin` a generation was a file per channel)
reads as no guide, so that guide is downloaded again by itself and its folder goes with the
commit; the old index is read from its file once and held until then.

The Guide screen reads its group list again after a sync that rewrites the catalog, keeping the
open row and channel by name and id, so a group row never loads another group's channels or
checks the lock under an old name.

The Guide screen: at the top the programme focus is on (title, channel, times, what it is about)
over the channel's own colours; the groups as a row of chips, the source button first when there
are several; and the grid of six channel rows across the page, the time of now on a white pill over
the ruler. The listings asked for are those of the rows shown, as before the grid was this wide.
A run of half hours without guide data is drawn as one cell and is one stop for Left and Right;
on an empty stretch past the screen each press moves the view two hours. Down goes from
the chips to the grid; Up from the grid's top row, or Back, goes to the chips, and Up or Back from
there to the tab bar. When the player closes, focus is on the channel it ended on, and a grid that
was on now when it opened goes to now; one that looked at another time or day stays there.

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
`Route.Settings`, `Route.Streaming` (the wall), `Route.Service(serviceId)`,
`Route.ServiceGrid(serviceId, rowId)`, `Route.MovieDetail(sourceId, item, groupName, unlocked,
lookId, shownName)`, `Route.SeriesDetail(sourceId, item, groupName, unlocked, lookId, shownName)`,
`Route.SourceEditor(sourceId)`, `Route.PhoneAdd`, `Route.Welcome`. On a title page `lookId` names
the service whose look it keeps (null for the app's theme) and `shownName` the cleaned name the
card showed (null for `item.name`).

`Route.lookId()` is the look a route draws in: the service id for `Service` and `ServiceGrid`, the
route's `lookId` for a title page, null for everything else. The shell wraps each screen in
`LookScope(route.lookId())`, and the key hint footer, the dialogs and the toast in the look of the
screen on top (never while the player is up), so a pushed service page is in its look from its
first frame and a dialog over it never floats in the app theme's colours. A route without a look
composes exactly as before.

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
- Tab ids, in bar order (`Rail.items`): `home live guide movies series streaming library search
  settings` (shown as Live and Shows where the ids say live and series). `nav.go("sources")` opens
  Sources over Settings. In the bar the places are one dark pill in the middle, between the app's
  mark and name and, at the end, a pill with Settings and the clock.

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
(`Modifier.trackFocus()` does the same for a focusable built another way; what the layer keeps is
a `FocusSpot`, which can take focus again while its element is still there). When a layer comes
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
(the one `PlayerEngine`), `indexer` (the `XtreamIndexer`), `streamingIndex` (the
`StreamingIndex`), `streaming` (the `StreamingQueries` screens read: the index, or the debug
sample while it is on), `featured` (the `FeaturedQueries` for a featured title's details) and
`scope` (a main-thread scope that outlives screens). Screens read `streaming` and `featured`,
never `streamingIndex`. `App` runs `streamingIndex.run()` on an IO coroutine of its own beside
the background index, so neither delays nor stops the other. The graph is built off the main
thread: the `Store` reads its files on one IO thread and the saved Home (`Cache.readHome`) is read
on another, and nothing of it may be read before `App.ready` completes. The `OkHttpClient` (its TLS
set-up) is built on a third, and `ready` does not wait for it: the first request does.
`App.onCreate` itself only registers the image loader. `MainActivity` shows the shell once `App.ready` completes, with the
first screen (`startRoute`) already on the navigator, so that screen's load starts with the
shell's first frame. `MainActivity` is the one activity, launch mode `singleTask`, so every
launcher route reuses it. `App.foreground` is the instance that started last: only it touches
the player, so a finishing one whose callbacks arrive late leaves a newer one alone.
`App.inFront` is true while it is started, and `App.playerOpen` while the player screen is open
(setting a stream up included); the shell sets it.

### Home and Library (`core/Home.kt`, `core/HomeData.kt`, `ui/home/`)

The Store's lists hold refs, so a screen asks `HomeResolver.load` for the catalog entries behind
them, off the main thread, and `Home` turns the answer into cards (parental rules are applied
there, when the cards are built).

- One read by id per source (`Catalog.itemsByRefs`) answers every ref of a load, kinds mixed,
  each with the group its entry remembers (`g`) as the hint. The series of every episode entry
  go into that same call; a series' info file and a source's `recent.json` are read once per
  load. No category is decoded.
- Home shows up to six picks at the top (`Home.pickHeroes`: what to resume, a favourite channel,
  My List and new titles, taking turns), one of them open with its picture, plot and buttons and all
  of them as small stills under it; resting on a still opens that pick, and a pick's details are
  asked only once it is open. It stays until another is picked: Home never turns by itself. Under
  them come the rows of `Home.homeRows`: Up next (what is half watched and the favourite channels in
  turn), On now (the channels of history and favourites Up next does not show), New movies, New
  shows and My List. They are made from the rails below, whose cards keep the list they came from
  (`listId`), so a menu on a mixed row acts on the right one.
- Home's four Store rails show 60, 30, 20 and 30 cards (`Home.railLimits`). A list with a limit
  is resolved from its newest entry on, the limit and ten more at a time, and only while fewer
  entries became cards than the rail shows (`Home.shows` decides, so a title that is gone or
  hidden does not count); its answer ends with the entry that fills the rail. A full Continue
  watching list (300) or My List (500) so costs what a rail of it shows. Library passes no
  limits: its tabs show whole lists.
- `Home.requestLists` marks a resume point of an Xtream title for restoring (rebuilt from its
  saved name when the catalog dropped it) only when no hidden category could hold it,
  `Parental.canRestore`, asked once per source and kind. A rebuilt entry is marked
  (`HomeRes.restored`) and the same rule is asked again when its card is built.

```kotlin
val lists = home.requestLists(listOf(Home.RESUME, Home.FAV_LIVE, Home.HISTORY, Home.MYLIST))
val data = resolver.load(lists, sourceIds, recentLimit = 30, limits = Home.railLimits, shows = home::shows)
val rails = home.homeRails(data)
```

When a screen loads. A load is made under a `HomeStamp` of everything it reads: the Store's last
write (`Store.changes`), `Store.sourcesChanged`, the parental session, the screen's own reload
count, each source's `Cache.generation` and `Catalog.cleared`. `HomeResolver.stamp` takes it
before the load, never after. Home and Library load when they are on top and the stamp differs
from the one their rails were loaded under: after a Store write (300 ms after the last of a
burst), a sync, an unlock. Coming back on top under the same stamp (a menu or dialog closed, a
title page or the player left with nothing saved) reads nothing. Details files are not in a
stamp, so with the stamp standing `HomeResolver.detailsArrived(load)` is asked first: it is true
when a resume point of the load lacked details the cache has now (the series info that holds an
episode whose card could only open its series, the details of a rebuilt title), and then the
screen loads.

Home's last load outlives its screen (`ui/home/HomeMemory.kt`, one load with its stamp, for the
life of the process; it holds what the rails show, see the limits above). A tab switch drops
Home's screen, so a Home opened again builds its first frame from that load when
`kept.stamp.showsUnder(now)` (the same sources, no Clear cache since) and it has any card: no
spinner, the rails and the hero are there at once, built under the parental rules of that
moment (the hero's details as last shown are kept beside the load, for the same card only, and
a locked title still shows none). Then the rule above applies: the same stamp reads nothing, a moved one loads at once
(without the 300 ms wait) and the answer is applied in place, so for that moment a card's
order or progress can be one load old. A rail nobody has moved in (no focus, on its first card,
its row at the start) stays at its start when cards change (`RailState.setCards`), so the title
just watched shows first in Continue watching and Down lands on it; a rail with focus, moved along
or scrolled follows the card it was on. With no kept load or saved Home, or one that may not be shown, Home
opens on its wait as before. Sources without a catalog are still synced once per screen, and
the details of rebuilt titles asked once per screen, from the kept load too. What's on for the
channel rails is asked once the load has answered or found nothing to load, not from the first
frame: a listing request started there would be aborted by the load's answer and sent again.
What the guide holds is shown at once, then the provider is asked for the other channels one at a
time in the rails' order, each card showing its own answer (`Home.whatsOn`).

The first Home of a process has no kept load and builds its first frame from `home.json` instead
(`Cache.home`, a `SavedHome`), then loads at once as above.

- It holds what the first 12 cards of each rail resolved to (`Home.SAVED_CARDS`) and the hero's
  details, and of a title only what its card shows: no stream address, header or provider key, and
  no picture address that carries a login. So its cards only show: a press on one waits for the
  load and acts on the card that brought.
- `Home.fromSaved` makes a load of it: the lists are the Store's of that moment, in their order and
  with their positions, so what was removed or watched since is not there, and the cards are built
  under the parental rules of that moment (the session starts locked). With another set of
  sources it is not used.
- `HomeMemory.save` writes it on an IO thread 3 s after the last load or details, when it would
  change. Home loads only while it is on top, so nothing is written over and over during playback.
- Clear cache, Reset and a removed source delete it, and so does a sync that renames or drops a
  category: rules go by a category's name, and a title saved under the old one would escape a rule
  on the new one. A write whose load began before any of those is refused (`Cache.homeStamp`).
- Missing, damaged or of another `SavedHome.FORMAT`, Home opens on its wait.

When Home's rails are first drawn in a process it calls `reportFullyDrawn`, so logcat's "Fully
drawn" line has the time from launch to content (it means that only for a start on Home).

Home composes a rail from the moment the page, placed for the focused row, has the rail's top
above the footer, and keeps it composed from then on; 400 ms after the view last changed (or
after focus left the tab bar) it composes the one rail under the last in view as well, never
while focus is in the tab bar (`Home.railAhead`). The row under the focused one is always
in view, so Down lands on composed cards, and a rail asked to take focus is composed whatever
the page shows. A Home that opens so composes the picks and one or two rails
instead of all of them; the rails further down start loading their pictures when focus nears them.
A Home opened from the tab bar (Back from another tab) composes nothing under the footer while
focus stays in the bar, so it draws no frame after the tab's entrance.
Rows keep their places either way (`rowY`). The footer's Select label on Home and Library is a
derived state of the focused card, so moving along a rail composes the screen again only when
the label changes, and the fades of Home's hero and rows are read in their layers
(`graphicsLayer { alpha = ... }`), so a fade composes nothing; those layers do not clip.

Library is a tab, its four sections a row of chips. It opens with the load of the one list its section is made from (`Home.tabList`), shows
it, then resolves the other three and puts them beside it; a section chosen before those are
in shows the wait, not its empty state. Later loads resolve all four together.

### Widgets (`ui/widgets/`)

`FocusRing.kt`: `Modifier.focusRing` (the modifier every focusable uses), `FocusBox`,
`Modifier.defaultFocus`, `Modifier.trackFocus`, `Modifier.focusLift` (a focused card grows to
`focusScale`; on a service page it also lights a halo, which reaches 12 dp out, so a clipping list
needs that much content padding) and `Modifier.focusFill`
(a background in a shape whose change of colour animates over the focus time; `FocusBox` and the
list rows fill with it). `TsrShape` rounds at `Tsr.layout.radius`. These, `Modifier.onKeys` and
`Modifier.focusWhen` are modifier nodes (`ModifierNodeElement`), not `composed` modifiers: made
with the same arguments they compare equal, so a composable handed one in its `modifier` can be
skipped, and a focusable adds nothing to the composition. Their nodes read `Tsr.colors`, `Tsr.look`
and the focus layer where they sit (`currentValueOf`); the ring's node leaves automatic
invalidation on, which is what redraws it when the colours or the look change. A node that a lazy
list hands to another item forgets the item before (`onReset`); while the list keeps it, detached,
its layer stays and Compose may run the layer's block, so that block reads nothing from the
composition then. A colour or growth that changes before its element
was first drawn is applied at once instead of animated. `HeroArt.kt`: `HeroArt` (see Look), `ChannelIdent` (a channel's
card where there is no picture), `Still`, `LiveLine`. `Cards.kt`: `MediaCard` (a picture with lines
under it), `ChannelCard`, `GroupChip` (the chips over a wall), `Modifier.focusFrame` (the ring
around a part of an element), `CardProgress`, `WatchedMark`. `Basics.kt`: `ActionButton` (a 40 dp
pill; `primary` is the one white button of a view), `Spinner`, `ProgressBar`, `LogoPlate`,
`EmptyState` (an icon in a disc, a title, one line, an optional button that takes focus),
`KeyHints` (key caps; never wider than the content area: hints that don't fit whole are left out,
so list the important ones first), `Toast`. `Items.kt`: `ChannelRow` (the player's channel list: the pale fill, no growth,
since it spans its list). `TopTabs.kt` (the tab bar: Left and Right walk the tabs, and a tab opens its
screen once focus has rested on it, with focus staying in the bar; Select opens it at once and
goes into it. The rest (`TabRest`) is nothing after a lone press and 450 ms after one less than
500 ms behind another, so of the tabs a walk or a held key passes only the first opens, and the one
it stops on). `Dialogs.kt`: `ContextMenu` (with `MenuItem`), `ConfirmDialog`,
`DialogScrim`, all on the same dark panel over a darkened screen.
`KeyboardDialog.kt`: `KeyboardDialog` (an on-screen keyboard driven by the D-pad; a paired
keyboard types into it directly, Enter on it is Done, Play/Pause is Done, Rewind deletes) and
`PinDialog`. Lists are `LazyColumn`, `LazyRow` and `LazyVerticalGrid` with stable keys.

## Playback (`player/`, `core/PlayerLogic.kt`)

`PlayerEngine` (foundation, `App.get().player`) builds the one ExoPlayer with the shared
`OkHttpClient` and provider headers (`User-Agent`, `Referer`, `Origin`), and `VideoSurface(engine)`
draws it. Live TV's preview and the full-screen `PlayerScreen` both use it; only one plays at a
time: `engine.play(address, startMs)` replaces whatever played, `engine.stop()` gives the
connection back, `engine.player` is the ExoPlayer for listeners and tracks, `engine.streaming`
is true while a stream is loaded. A stream starts playing with 1 s of media buffered, and after
a stall with 3 s. The buffer holds up to 50 s or a fifth of the heap (16 to 48 MB), whichever is
less: it lives on the Java heap, and ExoPlayer's default size target would not fit on the
device. Nothing already played is kept, so a rewind asks the provider for the file again: a back
buffer comes out of the same allowance, and 12 s of it left a 4K file of 25 Mbit/s or more with
as little as half a second ahead. The stream's own HTTP client gives a host
8 s to accept the connection (catalog calls keep the app's 15 s).

ExoPlayer does not ask again when a load answers HTTP 4xx or a connection limit code such as
509: that is the provider refusing, and asking again at once only counts more connections against
the account, so the error is reported at once. Until a stream has played (reached ready once),
`StreamRetries` is the retry layer, for the playback plan below and for Live TV's preview alike,
and ExoPlayer is not a second one: any failed load of a progressive stream is reported without
another ask, and HLS and DASH ask once more, at once (`PlayerLogic.answerIsFinal`,
`loadRetries`). Once a stream has played, ExoPlayer reconnects as it does by default (three more
asks, six for live MPEG-TS), so a drop in the middle is ridden out as before.

`StreamRetries` asks again, with a fresh address, 1 s after a failure and 2 s after the next one.
That rides out an outage of two seconds (a 5xx or no connection), and a panel with one stream
allowed that frees the slot of the stream just closed a moment late (403, 429, 458, 509). A
channel that is down shows Trying again at once and the error card after about 3 s and three
requests. A stream that drops after it has played is first asked for again at once. 401, 404 and
410 don't heal by waiting: one more ask, at once, then the card. The retries end 5 s after the
first failure, so a host that never answers is asked twice (8 s each) and reaches the card in
about 17 s. The stream is released before the wait, and the wait is part of the job that asks for
the address, so a zap, Back, the app leaving or the preview stopping ends it and no request
follows. A seek made during the wait moves where the stream starts.

`engine.warmUp` runs once, three seconds after the app's graph is ready and only while the app
is in front and no stream has started: off the main thread it reads the device's decoder list
for the usual formats and builds the ExoPlayer, which the first Select of a run would otherwise
wait for. It asks no provider for anything. With `adb shell setprop log.tag.TsrPlayer DEBUG` the
engine logs a count of the streams it starts and the requests it makes for them, how long the
player and each video decoder took to build, and each first frame drawn on a surface; never an
address.

The player asks `Catalog.streamUrl` and plays the address as `PlayerEngine.typeOf(address)` says:
`.m3u8` is HLS, `.mpd` is DASH, `.ts` and the file containers are progressive (ExoPlayer tells
MPEG-TS, MP4 and MKV apart by their content). An address whose extension tells nothing follows
`format`: `dash`, `hls` (the Roku channel's guess), else progressive; when such a stream fails
to open, `play(address, startMs, type)` retries it as the other type. Xtream live is asked for
`.ts` (ExoPlayer plays it and it is the panel's cheapest output), catch-up as the provider gives
it. The shell calls `PlayerScreen(request)`; it stops playback and then calls
`nav.closePlayer(PlayerResult(item, index))`.

Relay fallback, only for the source the relay settings name and only when they exist:

- Movie or episode: on a playback error (one that never played for want of a connection or a 5xx
  has its direct retries first: the relay would meet the same outage), on 18 seconds of buffering without progress, or when
  the file has an audio track and none of them can be decoded (ExoPlayer reports the track as
  unsupported), the player stops the direct stream, then calls `relayStart(mode = copy)` from
  the current position. If that errors or stalls it retries once with `compat`. While a relay
  session plays it sends `relayPing` every 15 s and `relayStop` when it ends. Seeks inside the
  relay playlist are local; a seek outside it restarts the relay at the new offset
  (`offset` + the playlist's own time is the title position).
- Live: on a playback error the direct retries above, on 18 seconds of buffering one retry
  direct, then `relayLive`.
- A stream that has played for 30 s earns its retries again, direct or relayed, so each drop of a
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
address is answered (or when the PIN pad is up and no stream is asked, unless the app is away). The player (a retry with its channel list
open) and Live TV's preview drop the listing in flight and the rows that wait before asking for an
address and ask the guide again once it is answered.

Full screen from Live TV's preview keeps the stream. The preview names its channel when it
starts the engine (`engine.play(..., ref)`). Select on the previewed channel while that stream
is loaded (`engine.holds(ref)`, playing or buffering) lets go of the preview without stopping
the engine, and the player that opens finds the stream and takes it over
(`PlayerSession.takeOver`) instead of ending it and tuning the same channel again: the picture
moves to the full-screen surface, the provider sees one connection throughout, and nothing is
asked a second time. The player sets up everything a start of its own sets up (the plan with
its retries, the Last channel target, the stall watch, the track choices, the guide fetch), so
an error or stall afterwards is handled as on any stream. In every other case the preview stops
first as before: another channel, a preview still waiting for its address or showing an error,
a preview that was paused under it (ExoPlayer pauses when the audio output is unplugged or
audio focus is lost for good; taken over, the player would open paused and behind the
broadcast), Play from the menu after a dialog covered the screen. A player that needs the PIN before its
first stream stops the engine, so nothing plays behind the pad. On the models ExoPlayer lists
as unable to give a running decoder another surface (older Fire TV boxes and Fire TV Edition
sets: AFTA, AFTN, AFTR, AFTEU011, AFTEU014, AFTEUFF014, AFTJMST12, AFTKMST12, AFTSO001) the
decoder is built again for the full-screen surface and the picture goes on from the next
keyframe; the stream is still not asked for again.

When the app leaves the front (`onStop`), the player saves the position, gives the stream and
the relay session back, cancels a pending zap and writes the store; `MainActivity` stops the
engine; Live TV stops its preview (a pending address included) and its guide tick. Back in
front, the player starts again where it was, once the device has a network (Wi-Fi takes a few
seconds to return after standby; it waits up to 15 s), through the PIN pad when the channel or title is
locked and the session is not unlocked (it locked when the app left). An error left on screen
stays, unless its channel or title is locked: then the PIN pad replaces it, so Try again can't
play it without the PIN. Catch-up resumes where it was after the PIN, as movies and episodes do. A player opened while the app is stopped (a late Play, the Last channel start screen) starts as
away (`App.inFront`): it records what to play and where to resume, asks for nothing, and starts,
banner or title showing, when the app comes back. Within the player the PIN is asked in Hide
mode as well as Ask mode, because a list loaded while unlocked still holds locked channels and
episodes.

A zap shows the new channel at once and asks for its stream after a pause of 250 ms
(`PlayerLogic.ZAP_PAUSE_MS`), or after the PIN. The stream that is left is released as the pause
starts (a locked channel leaves it playing behind the pad), so its decoder is torn down and the
provider's slot is free by the time the next is asked for. The pause turns a burst of presses into one
tune; presses further apart than that each tune their channel, one after the other. Until the
new stream is asked for, the player's ref is ahead of the stream asked for, and an answer for
that stream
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

What the player draws (`PlayerOverlays.kt`) uses the dark room, in the colour of the page it was opened from or of the accent, in every
theme (`PlayerTheme`; the options panel and the "other versions" card are dialogs, so they wrap
themselves in it). Text over the picture sits on a black gradient: the live banner and the movie
bar at the bottom, with their key hints on the row every screen uses; the movie title at the top
for its first seconds. The live banner shows the channel number, logo, name, badges (LIVE or
Paused, quality, CC, more than one audio track, catch-up, favorite), the group and place in the
list, the clock and sleep timer, and now (time, minutes left, progress) and next. The movie bar
shows the title and episode line, Catch-up, speed and Paused badges, a seek bar whose pending
target rides above the knob, the time played, what is left and when it ends at the speed it plays,
and after Down the buttons. The channel list (Left), the mini guide (Right) and the options panel
(Menu) are one kind of side panel, a sheet that floats 20 dp in from the edges: a header, rows filled
pale while focused, the row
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
  a small preview drawn in that theme's room (a picture melting into the page, the bar, a title over
  its buttons, cards), the theme's name and a line about it (`settings_theme_blurb_<id>`). Accents
  are swatches with their names, Picture (the room follows the page, see Look) a disc of all their
  colours. Select on a card or swatch saves `theme` or `accent`, and the app changes at once. The
  one in use carries a check mark; focus grows a card or swatch and rings it.
- **Sources**: Sources is not a tab. The section list shows how many sources there are; the
  section has "Manage sources" and a row per source (its type and what it holds), each opening
  the Sources screen over Settings (`nav.push(Route.Sources)`); Back comes back here.
- **Playback**: Up next, Preview channels in Live TV, Remember the last channel, Start screen
  (Streaming among the tabs it offers: `startScreen = "streaming"` opens the wall).
- **Streaming**: Service looks (`streamingLook`: Full, Colors only, or Off: the app's theme),
  Opening animation (`streamingEntrance`), then a row per service in `ServiceId` order, Shown or
  Hidden (`streamingHidden`, a JSON array of service ids, read and written through
  `SettingsModel.hiddenServices` and `setServiceHidden`). A hidden service leaves the wall only:
  its titles stay in Movies, Series and Search, and a row here brings it back. The list is written
  in service order and keeps an id this build does not know.
- **Filters**: Categories (English only or every language) and Channel quality. Categories also
  decides which service categories Streaming shows (see Streaming, The rules).
- **Parental controls**, **Data** (refresh all sources, the account guide, clear cache, storage,
  reset) and **About**, as on Roku. About adds Fonts, which opens `FontLicenceDialog`: Geist and each
  face of the looks named in its own type with its copyright line, and the licence text once for the faces
  that share it.

Keys: Up and Down move through the sections, each showing its options; Select or Right goes into
them; Back, or Left from a row or the start of a line of cards or swatches, comes back. In a
picker Left and Right move along a line and Up and Down between lines. Up from the first section
or the top of the options is plain focus movement into the tab bar (the section list is one focus
group, so Up from the options doesn't land on a section); Back on the section list falls through
to the shell, which moves focus to the tabs. Rewind and Fast forward page through a long section.
The footer shows what Select does and what Back does, plus Rew/FF on a long section.

## Streaming (`core/Service*.kt`, `core/Title*.kt`, `core/Streaming*.kt`, `ui/streaming/`)

A tab between Shows and Library. It opens a wall of tiles, one per streaming service the sources'
categories name, and each tile opens that service's page full screen in the service's own look.
The services, the detection rules, the title rules and the looks are ported from the desktop app
(Tsrust IPTV, its `catalogue.rs`, `language.rs`, `title.rs`, `services/index.rs` and
`services/query.rs`, and the service designs); the code is new. Nothing in Streaming asks the
provider for anything, with two exceptions, both described below: the relay source's service
categories, fetched once by the background index, and a featured title's details, at most one
request after focus rests on it.

What it does not do: no TMDB banners, trailers or translations (the app has no TMDB and is
English only); no reordering of services and no switch that removes the tab; the player keeps its
own look; no official logos or the services' own fonts (each wordmark is an outline copied from
the desktop's, and the type is bundled open-licensed faces); nothing of it on the Roku channel.

### The rules (`core/`)

Services. `ServiceId` holds the twelve services in the desktop's order: Netflix, Disney+, Apple
TV+, Prime Video, HBO Max, Hulu, Paramount+, Peacock, Showtime, Discovery+, Crunchyroll, Viaplay,
each with the desktop's wire `id` and its `brand` name. `ServiceFacet` holds what a category name
says besides its service (kids, docs, reality, anime, stand-up, asia, music, sports, podcast,
adult animation, uhd, dolby vision, dolby audio, hevc, and the four Disney+ brands Marvel, Star
Wars, Pixar and National Geographic). Declaration order is meaning in both enums: it breaks ties
when a name carries two services and orders equal counts on the wall, and facet ordinals are
stored as bits in the index files. Never reorder either; only append. `FacetSet.badge()` is a
card's quality mark: Dolby Vision before 4K. Service and brand names live in these enums and
nowhere else: they are proper names, and no string resource holds one.

How a category names a service. `ServiceDetect.match(name)` ports the desktop's matcher without a
regular expression: the name is folded to upper case with the root locale (under a Turkish device
locale the `i` of `netflix` would become a dotted capital and stop matching), split into tokens
and read against fixed word tables, so the JVM tests and Fire OS 6 give the same answer. A name
that names a service only through a Disney+ brand word (`MARVEL MOVIES`) is Disney+
(`brandOnly`); one that names Disney only as `DISNEY CHANNEL`, `DISNEY JUNIOR` or `DISNEY XD` is a
TV channel (`linearChannel`). Look-alikes match nothing
(`PARAMOUNT PICTURES`, `SKY SHOWTIME`, `DAZN PRIME`). `ServiceDetect.category(raw, name, is4k,
kind)` is what a cached category feeds: it reads `Group.raw` when the cache kept one, else the
cleaned name, and then adds 4K from `Group.is4k` (a cleaned movie or series name has lost its
superscript `⁴ᴷ`); a live category that is `brandOnly` or `linearChannel` feeds nothing.
`StreamingGroups.matched(groups, kind)` applies it to a movie or series list; the index build and
the relay source's matched pass both use it, so they agree on the same groups.
`ServiceDetect.VERSION` goes up whenever a change alters any answer, and the index rebuilds.

Language and the English-only rule. `ServiceLanguage.groupLanguage(name)` reads a category's
language as the desktop does (bracket codes, a leading tag, keyword tables, Arabic letters), as a
BCP 47 tag or a group id (`multisub`, `exYu`, ...). Inside Streaming the Categories setting is
applied as the desktop applies it, not with `isEnglishGroup`: under `all` every service category
and copy is shown; under `english` a category is shown when `inEnglishScope(lang)` (no language,
English, multi-subtitle or African; `StreamingGroups.shown`), and a copy inside it when it is not
marked `ne`. The build computes `ne` per copy as `ServiceLanguage.isNonEnglish` of the title and
the category (the category half once per group): a `DE - ` title inside `NETFLIX MOVIES` is out.
A service's own categories therefore count as shown where `isEnglishGroup` would hide them:
`VIAPLAY MOVIES` and `VIAPLAY SERIES` are in, so Viaplay keeps its tile, and so is `DISCOVERY+
SERIES MENA`; `[GE] NETFLIX`, `TURKISH NETFLIX` and `DANSK NETFLIX` are out.

Title cleaning and the merge key. `TitleRules.name(raw)` turns a provider's title into what a
card shows (`display`), its year, a dropped origin tag such as `(US)` (one of 52 country codes,
`ORIGIN_COUNTRIES`) and the merge `key`: `TitleRules.fold` of the display, lower case with
accents folded through a table copied from the desktop, punctuation kept (`CSI: Miami` and
`CSI Miami` stay two titles). `base` strips language prefixes (`EN - `, `|EN|`, `D+ - `),
quality marks and a trailing year. The patterns are written for a backtracking engine (possessive
runs, end-anchored patterns searched only near the end) and spell every case-insensitive letter
out, because the JVM's and Android's engines differ from Rust's on both speed and the dotted and
dotless i; a differential test holds them to the Rust shapes. The index build asks the rules of
every title, so a pattern is asked only of a title holding the characters a match needs (a
bracket for a tag, a dash for a dash year, a quality word at the end), through one matcher per
thread, and spaces are collapsed and the current year read without one; a plain title asks no
pattern. A second differential test holds the answers to the rules as they were without those
checks (`TitleRulesBefore`, in the tests) over 600,000 fixture and generated names.
`M3u.titleBase` is an older port of
the same rules and stays as it is: M3U series ids hash its output. `TitleMerge` merges copies of
one base across sources: with fewer than two distinct origin tags every copy keys on the base,
with two or more a tagged copy keys on base and tag; years come from the titles, else from
provider years one apart or closer (`keyYears`); a copy with no letters keys on its own ref.
`TitleMerge.rank` orders a title's copies, lower first: language (none or English, then
multi-subtitle, then any other), quality (plain, then Dolby Audio, then HEVC, then 4K and Dolby
Vision, the heaviest streams), the source's position in the Store, the category's position, the
item's position. The build-time preferred copy, the lowest `(rank, ref)` of all, names the title
(`TitleRules.shownName`) and gives the date and rating the rails sort by. `TitleRules.VERSION`
goes up whenever any of this changes an answer.

The rows of a service page. `ServiceRows` is the only copy of the row rules; screens read them
from it. `rails(service, counts)` gives New when any title is dated, Top (by rating) at 10 rated
titles (`TOP_ROW_MIN`), New series and New movies when both kinds are dated, and a rail per facet
of `ROW_FACETS` with at least 6 titles (`FACET_ROW_MIN`), most titles first; on Disney+ a brand
needs one title (`BRAND_ROW_MIN`) and goes to the brand tiles instead of a rail. `sections`
adds Continue watching and My List and orders everything as the service's own page does
(`layout(service).rowOrder`): Netflix opens on Continue watching, New and Top; Prime Video on New
movies; Disney+ on its brand tiles. Netflix, Apple TV+, Prime Video and HBO Max number their Top
row (`numberedTop`), ten titles (`NUMBERED_LIMIT`), at look level Full only. A rail asks for 30
titles (`ROW_LIMIT`) and ends in a See all tile when it holds more. A service with fewer than 24
visible titles (`FEW_TITLES`) shows instead one rail of every series and one of every movie
(orders `all-series`, `all-movies`), with a line saying it has few titles. `inRail` says which
titles an order holds; a facet rail counts a Dolby Vision category as 4K (`hasFacet`).

### The index (`StreamingFiles.kt`, `StreamingBuild.kt`)

The Streaming index is built from the catalog cache and the Store only. `StreamingBuilder` and
`StreamingIndex` hold no `Catalog`, `Http` or provider, so building it and reading it cost no
provider request; the tests assert that the fake HTTP layer records no call.

Files, under the cache root (`STREAMING_INDEX_VERSION` is 4; a part or generation of another
version is rebuilt):

- `{sourceId}/svc-part/`: one part per source. `stamp.json` (`PartStamp`: the format and rules
  versions, the year, the meta's `syncedAt`, a fingerprint of the cache as the part was built, a
  hash of the groups, and every matched category (`PartGroup`) with its state `items`, `empty` or `unknown`,
  the key and length of its copies file and the size and time of its items file) and one copies
  file per category that holds a copy, `c-{key}.bin`: its `PartCopy` records in binary, sorted by
  title base. The key is a hash of everything the copies are made from: the items file's bytes,
  the category's id, kind and names, the rules and the year (a title's year counts up to two
  years ahead). A category's place and service are in the stamp, not in the file. `stamp.tmp` is
  a stamp on its way to replace `stamp.json`.
- `~services/current.txt` names the generation readers use (`g{n}`). In `g{n}/`: `summary.json`
  (`IndexSummary`: the sources and part hashes merged, and per service its categories, title
  counts by the set of categories a title sits in (`Combo`), and the size and start of each
  order), which the index keeps in memory; `s-{service}/titles.jsonl`, one `TitleRow` per merged
  title with its copies, preferred first; `s-{service}/orders.bin`, the service's orders one after
  another, each the title byte offsets of one order (`all`, `all-movies`, `all-series`, `new`,
  `top`, `new-movies`, `new-series`, and `facet-{id}` per facet with a member); `refs.bin` and
  `keys.bin`, 13-byte records sorted by hash (`fnv64`) that say which service holds a ref or a
  merge key, and where. `g{n}.tmp/` is a generation being built, and `damaged` marks a generation
  a reader found broken. `~services` can never be a source folder: `safeName` writes `~` only
  before two hex digits.

A title row is bounded (`TitleBounds`), counted in UTF-8 bytes after JSON escaping: a name over
512 bytes is cut with an ellipsis, a key is cut to 512 bytes (keys that agree that far are one
title), a poster address over 1,024 bytes and a rating over 32 bytes are dropped, an item whose id
is over 256 bytes is not indexed, and a row keeps at most 32 copies (`COPIES_MAX`: the best of each
category first). The writer checks every line against `TITLE_LINE_WRITE_MAX` (48 KB); the reader
reads at most `TITLE_LINE_MAX` (64 KB) from an offset, so a zero-filled file can never make it
read to the end. Every cut is made once, when the copies are made, so the merge, the row and the
card agree.

A build (`StreamingBuilder.build()`, one at a time under the index's mutex, on a thread of its
own at the lowest priority so the screens and the image decoders go first):

1. Per saved source, in Store order, a fingerprint over the format and rules versions, the year,
   the meta (`syncedAt`, `lazy`, `wholeIndexed`, `matchedIndexed`) and every matched category (id,
   position, both names, 4K flag, count, its items file's size and time, and `wholeEmpty`). An
   equal fingerprint and copies files of the lengths the stamp gives keep the part, and nothing
   is read. Otherwise the part is brought up to date one category at a time. A stamp of other
   rules or of another year hands no copies on: every category is made again. A category whose
   items file has the size and time the stamp recorded keeps its key. Any other items file is
   read and hashed: when the stamp already holds copies under that key (a sync wrote the same
   items again) nothing is made; when not, the items are read, each goes through the title
   rules, and the copies are written to `c-{key}.bin` and synced. The items are read from the
   file's bytes in place (`PartItemReader`): only the six fields a copy is made from become
   strings. It reads the one shape the cache writes and gives up at anything else (white space,
   a nested value such as a playlist item's headers, a file cut short); such a file is decoded
   by the serializer as before, and a test holds the two readers to the same items over
   generated and damaged files. Then the new stamp is synced
   and renamed over the old one, and the files it does not name are deleted. So a sync that
   brought nothing new costs reading the items once, and one that changed three categories
   makes three. A copies file that is not as long as its stamp says is made again. One that
   has its length and does not read back as its copies (zeros where storage lost the bytes)
   stops the merge that reads it and is deleted: the last generation keeps answering and the
   next build makes that category again. A sync that
   commits during the build makes it build that source once more. A deleted source's folder is
   never recreated. `BuildReport.partsBuilt` counts the stamps written, `categoriesBuilt` the
   categories whose copies were made.
2. A merge is due when the parts on disk (the sources with a part, in Store order, each with its
   stamp's hash) differ from `summary.parts`, or when no usable generation is on disk. No clock is
   compared: a merge the app was killed in is made up at the next start, and a re-sync that leaves
   a source's categories as they were keeps its part's hash and merges nothing. The hash covers
   what a merge reads of each category: its names, place, service, state, count and copies key.
   The merge reads every part one service at a time through one cursor per copies file, takes
   each block of equal base across them, resolves keys with `TitleMerge.resolveBase` and writes
   titles in (key, year, kind) order, so a title's line number is its tie rank in every rail. A
   service fed by more than 256 copies files (`CURSOR_MAX`) has them merged into run files
   first, 256 at a time, so the open files stay bounded. Every file of the new generation is
   synced, the folder renamed into place, `current.txt` written and synced, and every generation
   older than the previous one deleted (readers may still hold the previous).

Memory. A build holds at most one buffer as long as the longest items file it read (let go
before the merge), one category's items and copies, one
open copies file with a 4 KB buffer per category of the service being merged (256 at most), one
block of equal base across sources, about 18 bytes per title of the service being merged (12
more while its orders are written) and 16 bytes per ref and key record. It never holds a
source's or a service's titles as a list. `:core:heapTest` proves it: 200,000 titles from four
sources of 50,000 and from one source of 200,000, in a 48 MB JVM with `-XX:-CompactStrings` (Fire
OS 6 stores two bytes per character). An `OutOfMemoryError` in a build removes what it had not
finished, keeps the last generation and reports `outOfMemory`.

Failures. A storage error removes the files and folders the build had not finished and the last
generation keeps answering
(`IndexStatus.lastError = "storage"`, `"memory"` after running out of memory; never shown as
text). Clear cache or Reset during a build abandons it with nothing new left behind. Every file
operation of the build goes through `Cache.underReadLock`, one buffer at a time, so Clear cache
never waits for a whole file.

### Run time (`StreamingIndex.kt`)

`StreamingIndex.run()` first loads the generation `current.txt` names, so the wall answers at
once from what the last run built. Then once a second it looks for a reason to refresh: start-up,
a sync that ended, the background index's `revision`, `store.sourcesChanged`, Clear cache
(`Catalog.cleared`), a generation a query found damaged, and every 60 s. While a background pass
runs (`indexer.active`), the pass's `revision` and the 60 s poll refresh at most every two minutes
(`PASS_REFRESH_MS`) and once more when the pass ends: every refresh merges all the services again
and reloads the open Streaming screens, and the pass moves its revision every five or ten
categories. A step of the pass does not wait while some source has service categories of a kind
and none of them was fetched when the loaded generation was built (`Loaded.awaitsFirst`): the first
films and the first series of a new account, or after Clear cache, show as soon as they are on
disk. After that, during a pass, the wall's counts and a service's rails fill in every two minutes,
not every few categories; the other reasons refresh at once as before. A refresh runs only while
the idle gate is open, no sync running and 3 s since the player last held a stream or was open or
the app was last away (`App.idleMs`); the build waits on the same gate between categories.
`refresh()` builds and, when the build merged, loads the new summary. Once per loaded
generation, behind the same gate and after the refresh that may replace it, the loop asks the
cache what the saved rows of a service page would ask it (`fillSavedAhead`, see Queries): the
first page opened then waits for none of what the cache holds. `status`
(`IndexStatus`: `generation`, `ready`, `building`, `lastError`) is what screens watch;
`generation` only ever rises, also when Clear cache drops the index and the folders restart at
`g1`. Clear cache drops the summary in memory the moment `cleared` moves, so screens see "not
ready" before the next tick. A generation whose files do not read back as its summary says (a short
orders file, a title line missing or not decoding, a missing title file, a torn `refs.bin` or
`keys.bin`) is
damaged: `StreamingFiles.markDamaged` marks it, it is dropped from memory, every query answers as
if nothing were loaded, and the next refresh merges a new one. A file gone because a swap
happened under a read reloads `current.txt` once and reads again. The index logs nothing; `App`
logs only that it stopped, with the error's class name.

### Queries and the read-time rules (`StreamingIndex.kt`, `StreamingFilter.kt`)

Screens read `StreamingQueries`: `wall()`, `rails(service)`, `page(service, rail, from, limit)`,
`continueWatching`, `myList`, `featured`, `servicesOf(ref)` and `resolve(copy)`. Every query runs
on the IO pool against the summary in memory and the lines it needs, never a whole
`titles.jsonl`.

The read-time rules (`ReadRules`, read once per query from the Store and `Parental`) are applied
to each copy whenever a list is read, never at build time: the copy's source is saved, its
category is shown by the language rule and the copy is not `ne`, neither the copy's ref nor its
category's group key is hidden, and it is not locked while Hide mode filters. A hidden copy never
hides a title another category still offers; a title with no visible copy is gone from every list,
count and featured set. The copy a title shows is its visible copy with the lowest (locked, rank,
ref). A title is locked only when every visible copy is (controls on, the session locked, the copy
or its category locked by hand or by an adult name), and then carries nothing but its kind, key
and the copy the PIN check needs: an empty name, year, poster and rating, no badge. Hidden
services (`streamingHidden`) leave the wall only.

- Counts on the wall and the rails come from the summary's combos under the category-level rules,
  then each hidden ref (and in Hide mode each locked ref) is looked up in `refs.bin`, all in one
  open, and its title's share taken out. A rail's count always equals the titles its pages hold.
- `wall()` gives tiles in `ServiceId.wallOrder` (most titles first, only services with a visible
  title). `WallTile.pending` says one of the tile's categories is not fetched yet and its source's
  sync or the background index can still fill it (`willFill`); `Wall.pending` is true while any
  tile is pending, any sync runs, or no generation is loaded yet.
- `page` reads an order from its cursor and stops at `limit` titles (at most `STREAMING_PAGE_MAX`,
  200) or after `max(limit * 4, 200)` entries, handing back the cursor, so a page never reads
  without end behind hidden titles.
- `featured(s)` reads `top` and `new` interleaved, then `all` (undated, unrated titles, as an M3U
  playlist gives, are in `all` alone), and stops at 8 candidates with posters, or 8 at all once
  120 entries were examined, or after 600. Never a locked title; titles with posters first.
- Continue watching and My List find an entry by ref in `refs.bin` (an episode by its series),
  else, for the newest 100, by the cached item's full name through `keys.bin`, remembered per
  generation. The cached items are read by id, no category decoded: one `Cache.find` per source
  for both kinds (Cache, Reads by id). The run loop asks for the newest 100 of both lists
  ahead, once per generation (Run time), so a page asks only for what was saved since and for
  what the cache did not hold then: the look ahead remembers no miss, because a category that
  feeds no service can be fetched later without a new generation, and only a page's own miss
  stands until the next one. One card
  per title; the entry's own copy is shown when it is visible, so resume finds
  its position. A saved entry is judged by the parental rules alone, on its own copy (for an
  episode also its series ref) and the category that copy sits in: hidden or Hide-locked, it is
  left out; locked in Ask mode, it is listed locked with progress 0 and an empty label, whatever
  other copies the title has. The language rule is not asked: a position the user saved stays
  theirs.
- `servicesOf(ref)` counts only a copy the lists show, and checks that the title line holds the
  ref itself, so a 64-bit hash collision cannot answer wrongly.
- `resolve(copy)` reads the cached item from the cache only: the one item cut out of the file of
  the category with the indexed id (`Cache.item`), wherever a re-sync moved it, else through
  `ids.idx`. A deleted source resolves to nothing.

Featured details (`FeaturedDetails.kt`). Opening a service asks nothing. `cached(title)` answers
details already in the cache. `afterRest(title)` is called once focus rests on the featured title,
the screen is on top and the entrance has ended; it waits `FEATURED_REST_MS` (1500 ms) and makes
one polite request through `Catalog.movieInfo` or `seriesInfo(polite = true)`, one at a time
behind its own mutex, never twice for the same ref in a session. It asks nothing for a locked or
hidden copy (checked before and after the wait), an M3U copy or a deleted source. Leaving focus
cancels the wait and the request, and the ref may be asked again later. No stream is opened for a
featured title, a card or a tile; only the player opens one.

### Looks (`ui/streaming/look/`, `ui/streaming/looks/`)

A look is data: `LookSpec` (in `LookSpec.kt`, which imports nothing from Android or Compose, so
the look tests run on the JVM) holds the palette (`LookPalette`: the app's colour tokens plus the
ring `band`, the halo `glow`, the wall tile's `brand` and `brandInk`, the wordmark's `mark`, a
`gradient` for thin rules, and the rank numerals' outline), the type (`LookType`: a bundled face,
display, headline and title sizes and weights, tracking, `LookCaps` for capitals, the numerals'
face and weight), the shape (`LookShape`: card and button radii, `CardKind` POSTER or WIDE for
rails and for Continue watching, a hairline at rest), the focus (`LookFocus`: GROW, GLOW or
OUTLINE, a scale up to 1.08, 120 to 260 ms, a caption under every card or the focused one only),
the featured variant (BILLBOARD, art to the right and top edges; FRAMED, Disney+'s art inside a
rounded card), the entrance's length (600 to 1,200 ms; it plays in 0.65 of that, `PACE`) and the wordmark (`WordmarkSpec`: outlines
in SVG path syntax, copied from the desktop's `brand.tsx`). Each service has its own
`<Name>Look.kt` and `<Name>Entrance.kt` under `looks/`; `Looks.all` lists the twelve in
`ServiceId` order and `Looks.get(id)` finds one. `DefaultLook` is what a look starts from and
what its parts fall back to below Full: a plain dark page with an accent, not the app's room, which
stops at a service page's door.

How a screen takes a look. A route names it (`Route.lookId()`); the shell wraps the screen, the
footer, dialogs and toast in `LookScope(lookId)`. `LookScope` reads `streamingLook` and builds an
`ActiveLook`, which screens read through `LocalServiceLook` (null outside a service) and never
from the setting:

| Part | Full | Colors only | Off |
| --- | --- | --- | --- |
| Palette (through `TsrScope`), ring band, halo colour | look | look | app theme |
| Wordmark | look colours | look colours | the page's text colour |
| Face, type sizes, capitals | look | the app's face, `Tsr.type` | the app's face, `Tsr.type` |
| Card and button radius, card kind, rest border | look | 8, 8, poster, none | the app's, poster, none |
| Focus kind, scale, timing | look | grow 1.06, 140 ms | the app's |
| Featured variant, numbered Top row | look | billboard, not numbered | billboard, not numbered |
| Captions | look | under every card | under every card |
| Row order | service's | service's | service's |
| Entrance | when `streamingEntrance` is on | never | never |
| Wall tiles | brand colours | brand colours | brand colours |

At Full and Colors only `LookScope` provides the look's `TsrColors` and `TsrLook` through
`TsrScope`, so `focusRing`, `focusLift`, `ActionButton`, dialogs, toasts and the footer take them
without code of their own. Focus is always visible: a ring in the look's accent with the look's
band just inside it, so the ring reads over any picture. Row order stays the service's at every
level because it is content, not styling. Every look is dark.

What a look changes: every colour; the face, display, headline and title sizes and weights,
tracking, which kinds of text are in capitals, the numerals' face, weight and outline colour; card
and button radii, the rest border, the card kinds; the focus kind, scale, time and caption mode;
the featured variant; the entrance's length and art; the wordmark; the brand tiles' foot glow.
What it cannot change: card sizes (110x165 and 196x110 dp), gaps, the rail and header heights, the
line a focused rail slides to, the featured title's height and where a billboard's picture
starts, the badge style, the numerals' outline style, the kicker's place, and the rows and their
order (`ServiceRows`).

Capitals per kind of text. `LookCaps` says which of the kicker, buttons, headings (rail titles and
the See all heading), brand names, titles and captions a look sets in capitals, and the letter
spacing of capitalised labels (`trackingEm`; `buttonTrackingEm` where the desktop spaces a
look's buttons by a value of their own, as Hulu's 0.1 beside 0.14); a look that sets only `caps`
gets `LookCaps.HEADINGS_AND_BUTTONS`.
Screens and title pages ask through `ActiveLook?.cased(TextPart, text)` and `tracked(TextPart,
style)`, which spaces capitalised labels and never a title or a caption (a caption is a line of
110 dp and would lose a word to it).
Showtime sets every kind in capitals, captions included; Crunchyroll and Paramount+ only their
buttons; Hulu its kicker, buttons, rail titles and brand names, with titles as written; Netflix
and Viaplay only the kicker.

Faces. Each look's display face is a static, Latin-subset TrueType file bundled in `res/font`
(`svc_<face>_<weight>.ttf`, listed in `Faces`), never a service's own font: Hanken Grotesk and
Bebas Neue (numerals) for Netflix, Nunito Sans, Inter, Source Sans 3, Outfit, Albert Sans, Plus
Jakarta Sans, DM Sans, Montserrat, Manrope, Lato and Figtree. All thirteen are under the SIL Open
Font License 1.1; each licence is in `assets/licenses/fonts/<face>.txt` and Settings > About >
Fonts shows them. Each file is a real instance of its weight; the rank numerals' weight goes
through `FaceSpec.nearestWeight`, so a face with one file is never given a synthesised bold. Body
text stays in the app's face.

Contrast. `LookContrastTest` holds every look, and `DefaultLook`, to 4.5:1 for text (`fg`,
`fgMuted`, `fgSubtle` on every page and panel colour, `accentText`, `accentFg` on the accent,
`danger`, the wall tile's ink on its brand colour) and 3:1 for the focus ring (on the page, the
panels and the band) and the wordmark and numerals on the page, with `Contrast` (WCAG 2.x, a
translucent colour judged as drawn over what is under it). Where a desktop colour falls short the
TV's look moves it, for example Paramount+'s ring is the full brand blue and Viaplay's ring and
focused Play use the desktop's focus rose with dark text. Text over pictures is judged in
emulator captures, not by the test.

### Motion: the entrance (`Entrance.kt`, `looks/*Entrance.kt`)

`EntranceHost` plays a look's `EntranceArt` over the page when the look is at Full,
`streamingEntrance` is on, `StreamingMemory.entranceDue(service)` (once per service while the
process lives: a relock or a return from standby does not replay it) and the system animator
duration scale is not 0. It is decided when the page first composes. The host marks the
service entered as the overlay starts, so Back during it does not bring it back next time.
`ServiceScreen` starts the page's read from the index when the page is pushed, on the IO pool, so
it runs while the entrance plays; when the wall has read the page ahead, the page starts from that.

The entrance has its own clock (`EntranceClock`), not a tween. It starts in the frame that pushes
the page, over the overlay drawn alone, and each frame moves it on by the time since the last
frame, at most `ENTRANCE_STEP_MS` (120 ms, `entranceStep`), so a long frame slows it instead of
jumping past a beat. Each look names two points of its entrance (`EntranceBeats` in its
`<Name>Entrance.kt`): `rest`, where its picture stands still (the wordmark whole), and `reveal`,
where it first lets the page show; the overlay covers the whole screen until `reveal`.

The page is composed beneath the overlay once the overlay has drawn its first frame, and builds
its first screen there while the opening plays (`EntranceStage.OPENING`): one step in each frame that
follows a frame on time, a step being a part of the featured title (its text, its buttons, its
art), a rail's empty row or one card. A frame is on time when it came within 20 ms of the one
before, or within 1.5 times the shortest gap the build has seen (`ON_TIME_MS`, `ON_TIME_SLACK`),
so a step that ran long is followed by a frame the motion has to itself. The page is ready once
`ServiceScreenState.firstScreenWhole()` has been true for two frames (`WHOLE_FRAMES`) and a frame
comes within 50 ms of the one before (`QUIET_MS`, so the hand-over does not start on the long
frames of pictures still arriving). A clock that reaches `rest` with the page ready plays straight
on, and the entrance lasts the look's own length. Otherwise it holds at `rest` while the page
finishes beneath the cover, six steps a frame, until the page is ready or 2.5 s have passed
(`REST_LIMIT_MS`), and then plays the rest of the entrance over the page.
A slow device shows the wordmark standing a little longer. The overlay fades out over its last
200 ms.
Any key down ends it at once, also before the page exists: Back is passed on and pops to the wall,
every other key (and its key up) is used up, so a key pressed blind opens nothing nobody has seen;
the page then composes at once and takes focus as it does without an entrance. Until the page can
take focus, a focusable box of the host holds it, so keys reach the host and not the covered wall.
No key hints show while it plays.
The featured title waits for it to end before its rest timer starts. Each `<Name>Entrance.kt`
draws only from `progress()` read inside draw or layer lambdas, with the look's wordmark, colours
and shapes: no images, no blur, no text. `FadeEntrance` is the plain one.

A service page composes only the rails around the one focus is on: two behind it and three ahead
(`RAILS_BEHIND`, `RAILS_AHEAD`), so the rails in sight after a step Up or Down are already built.
A rail that leaves this window is dropped, with its cards and their posters, and comes back
through the reveal at the place along its row its state has kept. The window's rails come in a
step per frame, nearest the focused row first: a step is a rail's empty row or one card (three
steps a frame with the page in sight), a rail is done once the cards in its view are there, and a
card not shown yet is an empty box of its exact size, so nothing moves when it arrives. Rails in
sight are built at once; the others of the window wait until no key has gone down for 250 ms, so
nothing is built beside a slide it is not part of. Under an entrance only the featured title and
the rails whose heading shows on the first screen are built, as the entrance's section says, each
rail as far as the cards in its view; nothing arrives once the entrance shows the page, and the
other rails follow when it has ended.
Focus or a key on a rail shows it whole at once. Composing every card of every rail in one frame
held the main thread for seconds on a first open, and composing every rail of a page, even a step
at a time, kept it building and loading posters for seconds after it showed.

### Screens and the remote (`ui/streaming/`)

The wall (`StreamingWallScreen`, `ServiceTile`). Tiles four to a line, 16:9, each the service's
wordmark on its brand colour with how many titles it holds, in the order `wall()` gives; the
screen neither sorts nor filters. Tiles keep their brand colours at every look level and have the
app's ring. A tile still filling shows its count beside a small breathing dot, and Loading only while
it has no title yet. The wall draws in the app's
theme. Select opens the service; Menu (or holding Select) offers Open and Hide this service.
States: tiles, with a quiet line under them while a sync or a pass can still add titles; a loading
state after 300 ms while there are no tiles yet and more can come; an empty state when nothing can,
and another when every service the sources carry is hidden. Coming back, focus returns to the
tile of the service opened last (`StreamingMemory.lastService`), and a reload that takes the
focused tile away leaves focus at the same place.

The service page (`ServiceScreen`, `ServiceScreenState`, `Featured.kt`, `ServiceRail`,
`ServiceCards`). The wordmark, the featured title (art, a kicker, the title in the look's display
style, a meta line, the plot once details arrive, Play, Details and My List, the last keeping its
label and showing a check while the title is in the list), then the rows `ServiceRows.sections`
gives. The focused rail slides to a fixed line under the wordmark and the featured title fades as
the rails rise; a rail whose heading would end under the key hints is not drawn until it fits.
Left and Right move along a rail and stop at its ends; a numbered rail moves by whole cards, so no
numeral is cut at an edge. Up and Down move between rows (Up on the featured title and Down on the
last rail are used up). Rewind and Fast forward (and Channel down and up) jump a page of a rail.
Select opens a title, Play plays a movie from its resume point or resumes a Continue watching
entry, Menu opens the title's menu (Details, Play for a movie, My List, Mark watched or unwatched,
See all in the row). Back returns to the wall. States (`ServicePhase`): loading (the wordmark, a
spinner and a line) while there are no titles yet and a pass can still bring them; empty, with
Back to Streaming; few titles; and ready, with a slim line while more may arrive.

A page's read is a query a section. Its first load goes on screen in two steps: the featured title
and the first three rows with cards as soon as they are read (all the opening screen holds), then
the whole page; a reload shows nothing until it is whole, so no rail leaves from under the focus.
The last read of each service is kept while the process lives, under a stamp of everything it
depends on besides the index's answers (`serviceStamp`: the index generation, the PIN session, the
Store's last write, whether numbering is allowed), and a service opened again shows it in its
first frame while the stamp still matches. The wall reads ahead the same way: 250 ms after focus
rests on a tile (before any tile has focus, the one focus will land on) it reads that service's
page from the index into the kept reads and, at Full, loads the look's font files, off the main
thread and without a provider or image request, so a first opening also starts from a read. A read
standing under an equal stamp is not made again: only the more-coming line is asked again, with
one `rails` query. Its counts are held in memory; it opens the index's files only for titles
hidden one by one (or locked one by one in Hide mode), to take them out of the counts.

See all (`ServiceGridScreen`). One row as a grid in the same look, six posters or four wide cards a
line (Continue watching uses the look's continue kind, every other grid its card kind). An order
pages through `page` with its cursor, 60 titles at a time (`GRID_PAGE`), asking for the next page
once focus comes within two lines of the end; Continue watching (up to 300) and My List (up to 500)
come whole. Rewind and Fast forward move two lines; Back returns to the card it came from.

Opening titles (`StreamingActions`). A locked title asks for the PIN first, in a dialog that names
nothing, and so does a title whose lock was added since the screen loaded. Then the copy is
resolved from the cache (no request) and the movie or series page opens in the service's look, or
the player starts; a copy the cache no longer holds toasts and the screen reloads. Play on an
Xtream movie listed without a container makes the one details request its page would make: it is
a user action. Continue watching plays a movie from its position and an episode as Home's resume
does, or opens the series page when its details are not cached.

Title pages from a service (`MovieDetailScreen`, `SeriesDetailScreen` with `lookId`). The page
keeps the service's look: background, buttons, footer, dialogs and toasts. The title shows the
card's cleaned name in the look's display style, and the look's capitals apply to the title, the
action buttons, Try again and the season tabs, which take the look's button shape at Full. Until
the PIN, a locked title's page shows no backdrop and its PIN prompt no name. Back returns to the
service page on the card it left. Play opens the player in its own theme over everything, and
Back from it returns to the title page in its look.

Screens reload on the index's `generation`, `parental.unlocked` and every Store write (after a
short settle, since writes come in bursts). A service page or a See all grid that comes back to
the front with none of these changed (from a title page or the player) keeps what it shows and
reads nothing. Everything a Streaming screen says lives in
`strings_streaming.xml`; data-dependent words (row titles, counts through `Sources.formatCount`)
come from `StreamingText`, and service and brand names from `ServiceId.brand` and
`ServiceFacet.brandName`, passed as `%1$s`.

Leaving a service: Back from a title page or See all returns to the service page; Back from the
service page to the wall in the app's theme, focus on its tile. A tab switch drops the wall's state
as for every tab, but its last read is kept while the process lives (`StreamingMemory.wall`) and
shown in the first frame when the tab opens again under the same stamp (the index generation, the
PIN session, the Store's last write); the wall still reads it again. A wordmark's outlines are
parsed once while the app runs (`WordmarkPaths`). Find other versions on a player error card opens Search, and the Guide key the
Guide: both leave the service on purpose. A parental relock (on return from Home or standby, or
while the player is open, once it closes) restarts the root plain, which is the wall again.

### Debug builds (`app/src/debug/.../debug/`)

`DebugSources` is what a debug build adds; its release twin in `app/src/release` has the same
members, all empty, and names none of the classes below, so none of their code reaches a release
APK. `MainActivity` runs `DebugSources.onLaunch(extras, filesDir, store)` before the first frame,
and again from `onNewIntent`.

- The Streaming demo source (`StreamingDemoProvider`, type `streaming-demo`, id `sdemo`): 51
  movie and series categories named the way providers name them (superscript 4K and Dolby Vision
  marks, an Icelandic category the English setting hides, kids, docu and anime, the four Disney+
  brands, the look-alikes `PARAMOUNT PICTURES` and `NORDIC SKY SHOWTIME`, and one invented
  category, `PEACOCK MOVIES (18+)`, that the parental rules lock by its name, so a locked title
  can be seen on the real index), invented titles
  (`DemoTitles`), and posters and backdrops drawn in code (`tsrdemo://`, `DemoPosterFetcher`). A
  few titles carry provider decoration on purpose (`EN - Name`, `Name (2021)`): Movies and Series
  show them as listed, Streaming shows the cleaned name, which matches the poster.
  Showtime has 14 series and no movies, for the few-titles layout. Every movie and episode plays
  one of the built-in Demo's three public test streams (`DemoProvider.onDemandStreams`); nothing
  else makes a network request. It is added when the app is launched with `--ez streamingDemo
  true` or finds the marker file `files/streaming-demo`, which is then deleted so a demo source the
  user removed stays removed; it is saved with `lastSync = 0`, so the start-up refresh syncs it.
- The Streaming sample (`StreamingSample`): invented answers to every Streaming query, with no
  file, cache or provider, for the screens' states. `--ez streamingSample true` switches
  `App.streaming` and `App.featured` to it and `false` back to the index; a launch without the
  extra keeps the current choice, `SAMPLE_DEFAULT` at start. `--es streamingSampleState <state>`
  picks a state, such as `wall-loading`, `wall-empty`, `loading:<service id>` or
  `empty:<service id>`, or "" for every service full; `StreamingSample.state` lists them all.
  Sample titles resolve with no stream address and cannot play.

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
- What a faster path replaced is kept where it can be compared: `JsonScannerTest` holds the row
  scanner to the one before it (`JsonScannerBefore`) over generated answers read in pieces of
  every size, `CacheWritesTest` holds a carried group to one decoded and put again and a run of
  on-demand groups to the same groups written one by one, and `XtreamSyncTest` counts the
  requests of every sync and pass it runs (an unchanged account, changed categories, a whole-list
  pass cut while it sorts and while it writes, a kept list from before a sync that brought a
  category, the live list against the categories' own answers, a cache the version before
  left, the daily round against a first index of the same panel, and lists that are empty, cut
  off, capped or short).
- `./gradlew :app:assembleDebug` must build with no warnings turned into errors; run it before
  handing off.
- `./gradlew :app:testDebugUnitTest` runs the app's JVM tests (`app/src/test`, and
  `app/src/testDebug` for debug-only code): navigation rules and other app code that needs no
  device (`NavigatorTest`). Three of them stand in for what only a device shows of recomposition
  and focus motion: `FocusModifiersTest` (the focus and key modifiers compare equal when made with
  the same arguments, which is what lets a composable handed one be skipped), `FocusLevelTest` (a
  focus animation moves frame for frame as the `animateFloatAsState` it replaced did, a turn back
  included) and `GuideRowTest` (what a guide row and its cells are handed when focus moves
  sideways: nothing new, but for the two cells focus left and reached).
- `:core` is compiled without the Compose plugin, so the compiler takes its classes for changeable
  and compares them by identity, and every reload would compose every card again.
  `app/compose-stability.conf` lists the models it may compare with `equals`. `StabilityListTest`
  fails when a class there has a property that can change, or no `equals` of its own.
- Device checks run on the Android TV emulator and on the Fire TV over `adb` (`fire/README.md`).

Streaming's rules are pinned by the desktop's own cases, exported into
`fire/fixtures/services/` (each file's `about` says where its cases come from):
`detection-cases.json` (the service matcher's cases), `language-cases.json` (the English-only
verdicts), `title-cases.json` (the 222 shared title cases), `title-rules-cases.json` (the unit-test
literals of the title rules and the copied fold table) and `merge-scenarios.json` (the desktop's
catalog scenarios). They are fixtures, frozen: a change to a rule that breaks one is a change of
behaviour against the desktop. Titles in every other Streaming test are invented.

- `ServicesTest`: the service table, facets and their stored bits.
- `ServiceDetectTest`, `ServiceLanguageTest`: every exported detection and language case, the
  look-alikes, the input rules on cleaned and raw names, the English-only rule inside a service.
- `TitleRulesTest`, `TitleMergeTest`: the 222 title cases, origin tags and years, the fold table,
  the patterns against the Rust shapes on generated titles, hostile long titles under a time
  limit; the merge key and copy rank.
- `M3uEquivalenceTest`: the M3U import against `M3uReference.kt`, the import as it was before
  it was made fast: the parser over the fixture, the benchmark's generated playlist, one that
  uses every attribute and directive and 6,000 damaged copies of them; markers, years, base and
  show titles over 400,000 generated titles; the catalog files of whole imports, 400 of damaged
  playlists among them. `M3uTest` has the playlist that did not change: no file written, the
  source's counts answered, nothing for the Streaming index to build, and what makes it be
  imported after all (a byte, a catalog file missing or cut short, another importer's stamp). It also holds
  the catalog files an import of the fixture writes to `M3u.IMPORT_VERSION` by a hash of them,
  so a change to an import rule or to what the cache writes fails there until the version is
  raised; without that, a playlist that never changes would keep the catalog of the old rules.
- `ServiceRowsTest`: each rail threshold one below and at its value, rail membership, the section
  order of every service. `ServiceScenarioTest`: the desktop's catalog scenarios end to end.
- `StreamingGroupsTest`: which of a real account's categories feed a service, under each language.
- `StreamingFilesTest`, `StreamingBuildTest`: the formats and readers; parts, the merge, what a
  re-sync, a deleted source, Clear cache, Reset, running out of memory, a cancelled build or a
  part file cut short leave behind, a merge the app was killed in, title line bounds, and that the
  build makes no provider request.
- `StreamingIndexTest`: the index as `App` builds it, over a `TestApp`: start-up, triggers,
  swaps, a storage failure, damaged generations, every query, and `FakeHttp.calls` empty
  throughout.
- `StreamingFilterTest`: parental hiding, locks and the language rule in every list, count and
  featured set (success criterion 5).
- `FeaturedDetailsTest`: no request before the rest, at most one polite request per title, none
  for a locked title or an M3U copy.
- `ProvidersWorkerTest` gained the relay source's matched pass, its budget and what follows a
  refusal or an unfinished round; `CacheTest` and `XtreamTest` gained `raw`, `wholeEmpty`, a part
  that survives a sync and what a re-sync keeps; `CatalogTest` yielding and polite calls and
  `cleared`.
- `:core:heapTest` runs `StreamingIndexHeapTest` alone in a 48 MB JVM with `-XX:-CompactStrings`
  (the test fails when run any other way); `:core:test` leaves it out and `check` depends on it.
  Run it after a change to the index build.
- App side: `LooksTest` (one look per service in `ServiceId` order, timings and focus in range,
  wordmarks drawable, faces and weights, capitals and numerals as the desktop sets them),
  `LookContrastTest` (the contrast rule above), `ThemeTest` (the app's look and rooms, what a service page starts from), `EntranceTest` (the entrance clock), `ServiceScreenStateTest` (a page's read: the two
  steps of a first load, the kept read, the read ahead), `NavigatorTest` (the Streaming routes and
  the paths out of a service), and in `testDebug` `StreamingDemoProviderTest` and
  `DemoPosterFetcherTest`.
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

Make something focusable (`ui/widgets/FocusRing.kt`). The ring by default, the pale fill with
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
    is Outcome.Ok -> engine.play(out.data)                      // ref = ... when the player may take it over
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
