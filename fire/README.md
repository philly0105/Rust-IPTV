# Tsrust IPTV for Fire TV

A sideloaded Fire TV app that does what the [Roku channel](https://github.com/philly0105/roku-rust-iptv) does: it loads M3U
playlists, Xtream Codes accounts and Stalker portals itself and is driven entirely by the Fire TV
remote. It is a native Android app (Kotlin, Compose for TV, ExoPlayer), ported from the Roku
channel's logic. [docs/design.md](docs/design.md) is the design every part is built against.

It runs on Fire OS 6 and later (Android 7, API 24). It was built for and checked on a Fire TV Omni
QLED on Fire OS 7.

## What it does

The same as the Roku channel: Sources, Home, Live TV with a preview, a TV guide with catch-up,
Movies and Series, Search, Library, a player with banner, channel list, mini guide, tracks and
sleep timer, parental controls and Settings. See the Roku README for the full list.

What differs:

- Streams play straight from the provider. ExoPlayer plays MPEG-TS, HLS, DASH, MP4 and MKV, so
  `.ts` channels and most movies need no relay.
- Gzipped playlists and XMLTV guides are read.
- Up to 20 sources.
- A Streaming tab (below).
- The look of the desktop app (below).

## The interface

It is the desktop app's: the places in a bar along the top (Home, Live, Guide, Movies, Shows,
Streaming, Library, Search, and Settings at the end), a picture at the head of the page, and the app
in the colour of that picture. **Settings > Appearance** keeps one of six colours instead, and has
three themes: Dark, Light (the same room, brighter) and OLED Black.

- **Home** opens on up to six picks: what you left half-watched, a favourite channel, My List, new
  titles. Rest on one of the small stills to open it at the top; it stays until you pick another.
  Under them are Up next, On now, New movies, New shows and My List.
- **Live** has the channel you are on at the top, with its preview, over the groups and a wall of
  channel cards that show what is on. The **Guide** shows the programme you are on over a grid as
  wide as the screen.
- **Movies** and **Shows** are walls of posters under one row of categories. A title's page is its
  picture with the words and buttons over it.

The desktop app's Game Day page is not here: it needs scores from ESPN, a service this app does not
use.

## Streaming

Many playlists sort their movies and series into categories named after a streaming service
(`NETFLIX MOVIES`, `DISNEY+ SERIES`, `APPLE+ KIDS`). The Streaming tab, between Shows and Library,
gathers them for twelve services: Netflix, Disney+, Apple TV+, Prime Video, HBO Max, Hulu,
Paramount+, Peacock, Showtime, Discovery+, Crunchyroll and Viaplay. It opens on a wall with a tile
for each service your sources name, the one with most titles first. A service none of your
categories names has no tile.

Selecting a tile opens that service full screen in its own colours, type, card shapes, focus style
and a short opening animation: its wordmark, a featured title, then rows such as Continue
watching, My List, New, Top rated, New series and New movies, and Kids and family,
Documentaries, Anime, 4K and the like where the service has six or more such titles (Disney+ has
Marvel, Star Wars, Pixar and National Geographic tiles). A row that holds more than it shows ends
in See all, a grid of everything in it. A title that several playlists or categories carry shows
once, its name cleaned of tags such as `EN - ` or `[4K]`. A service with few titles shows one
row of its series and one of its movies. Movie and series pages opened from a service keep its
look; the player does not. A hidden or locked title is never chosen as the featured one.

Parental controls hold everywhere in Streaming: hidden titles and categories stay out of every
row and count, and a locked title shows a padlock and asks for the PIN before it shows its name,
picture or anything else. The Categories setting (English only or every language) applies inside a
service the way the desktop app applies it: a category is left out when its name says another
language, and a title when its own tag does. A service's own categories (`VIAPLAY MOVIES`) count
as shown, so Viaplay keeps its tile.

Streaming works from what the app has already cached from your sources and asks the provider for
nothing when you open the wall, a service or See all. Two things do ask:

- With relay settings, the app does not download the whole movie list of the relay's Xtream
  source (the relay searches it), so it fetches that source's movie categories that name a
  service (and the few service series categories its English rule would skip), one at a time
  while the TV is idle, at most 40 per language setting, once. Each request gives way to anything
  else you do.
- A featured title's plot and backdrop: one request, queued behind everything else, after focus
  has rested on the title for a second and a half, and none for a locked title.

No stream is ever opened for a tile, card or featured title.

The 4K rows and the Dolby Vision marks on cards read the provider's own category names, which
the app keeps from each source's next sync on.

In **Settings > Streaming**: **Service looks** (Full; Colors only; Off: the app's theme),
**Opening animation** on or off, and a row per service to hide it from the wall or show it again
(a hidden service's titles stay in Movies, Series and Search). **Start screen** under Playback can
open the app on Streaming. The service looks use open-licensed fonts bundled with the app, not the
services' own fonts or logos; **Settings > About > Fonts** shows their licences.

## On the remote

- **Up** from the top of a page goes to the bar; **Left/Right** there open the place you rest on,
  and **Down** or **Select** goes into it.
- **Back** goes back a screen, to Home from another place in the bar, and asks before leaving on Home.
- On Home, **Down** from the buttons goes to the picks and on to the rows; **Back** from a lower row
  returns to the top, and from the top row to the bar.
- **Menu** (or holding **Select**) opens a menu for whatever is focused: favorite, My List, hide,
  lock, mark watched, refresh.
- **Rewind / Fast forward** jump a page in lists and grids.
- Movies and Shows open again on the category and the poster you left them on, until the app is
  closed.
- In Live and the Guide: **Left/Right** walk the groups, **Down** or **Select** goes into the
  channels, **Up** from their first row or **Back** returns to the groups, and **Up** or **Back**
  from there to the bar. In Live, **Select** on a channel previews it and **Select** again (or
  **Play**) goes full screen. With several sources, the source button is left of the first group.
- In the live player: **Up/Down** (or Channel Up/Down) zap, **Select** shows the banner, **Left**
  the channel list, **Right** the mini guide, **Menu** audio, subtitles, sleep timer, stream info
  and last channel.
- In the movie and episode player: **Left/Right** and **Rewind / Fast forward** seek, **Select**
  or **Play/Pause** pause, **Menu** tracks, sleep timer, playback speed (0.5x to 2x, back to
  Normal for each new title; catch-up too), picture shape (remembered for each movie or episode),
  mark watched and start over. **Back** saves where you are.
- In **Settings** (the gear at the end of the bar), **Appearance** has the three themes, shown as
  previews, and the colours: **Select** on one applies it at once. **Sources** is the second
  section: it lists your sources, and **Select** opens them to add, edit, refresh or remove one.
- In Search: type on the keys (or a paired keyboard; **Select** on the search field or **Menu** on
  the keys opens the full keyboard). **Right** from the keys' right edge goes to the results, or
  before anything is typed to the recent searches; **Back** returns to the keys. Punctuation can be
  left out: `greys anatomy`, `spiderman` and `911` find Grey's Anatomy, Spider-Man and 9-1-1.
- In the player's options, **Back** in a list (audio, subtitles, sleep timer, speed, picture
  shape) returns to the options; **Menu** closes them.
- In Streaming: **Select** on a tile opens the service; **Menu** on a tile offers to hide it. On a
  service, **Left/Right** move along a row and stop at its ends, **Up/Down** move between rows,
  **Rewind / Fast forward** (or Channel Up / Down) jump a page along a row, **Select** opens a
  title, **Play** plays a movie from where you stopped (or resumes a Continue watching entry),
  **Menu** opens the title's menu (details, play, My List, mark watched, See all), and **Back**
  returns to the wall. The opening animation plays the first time a service opens after the app
  starts, and on a slow box its wordmark stands a moment longer while the page gets ready; any key
  skips it, and Back during it goes straight back to the wall. In See all,
  **Rewind / Fast forward** move two lines and **Back** returns to the row.
- Every screen shows its keys along the bottom.

## Adding a source

On the first start the welcome screen offers the three ways below; later, Sources in Settings has
them under Add source.

- **From your phone**: choose Add from phone on the TV. It shows an address and a QR code; open
  it on a phone on the same Wi-Fi network, fill in the form and send it.
- **With the remote**: pick the type and type each field. A whole `get.php` or `player_api.php`
  link in the server field fills the server, user name and password.
- **Try the demo**: a built-in source made of public test streams.

### Private import and the relay

A private install can be given its sources, and the settings of the home relay
(`relay/` in the Roku channel's repository), in a file with the Roku channel's format: a list of sources, or
`{"sources": [...], "relay": {"url": "http://host:port", "key": "...", "sourceName": "My panel"}}`.

The file is not packaged in the APK, because every other app on the TV can read an APK. Push it
to the app's own folder after installing, and the app adds its sources on the next start and
deletes the file:

```sh
adb shell mkdir -p /sdcard/Android/data/com.philly.tsrustiptv.tv/files/import
adb push sources.json /sdcard/Android/data/com.philly.tsrustiptv.tv/files/import/sources.json
```

Start the app right after pushing: until it has read and deleted the file, apps with storage
permission can read it there. Other apps can also write that folder, so the app reads the file
only while it has no sources and no relay, that is on its first start or after Reset. A file
found later is deleted unread, as is a file over 1 MB; a file that is not a sources file is
deleted too. To import again, use Reset in Settings, push the file, stop the app with
`adb shell am force-stop com.philly.tsrustiptv.tv` (the file is read when the app's process
starts, and leaving the app does not end it), and start the app. The relay
settings are saved only when they name an Xtream source of the same file; a file without them
leaves a saved relay as it is.

With relay settings, Search asks the relay for the named Xtream source: it keeps an index of the
whole catalog, so Search finds every channel, movie and series, not only the categories the TV has
fetched. Movies, episodes and live channels of that source still start
direct. The app falls back to the relay only when a stream fails, stalls for 18 seconds, or has
audio the TV cannot decode. The relay serves one session for the whole house, so a relay session
on the Fire TV ends one on the Roku, and the other way round.

## Privacy

The app has no telemetry, analytics or account. It connects to:

- the sources you add: their playlist, guide and portal addresses, and the streams, logos and
  posters they list;
- only when you add the demo source, the public test streams it plays: Apple's HLS examples
  (devstreaming-cdn.apple.com), Mux (test-streams.mux.dev) and Unified Streaming
  (demo.unified-streaming.com);
- only with relay settings, that relay, which you run yourself. It gets that source's address and
  login (for the streams it converts and the catalog it indexes for Search) and your search text.

**Add from phone** opens a small web server on your local network (port 8888 of the TV) only
while that screen is open. It answers only at an address holding a random six-digit code, shuts
down after 10 wrong codes, and makes no outside connections.

Your sources, logins, favorites, history and settings stay in the app's private storage on the
TV; catalogs and guide data are kept in its cache, and deleting a source deletes its cache.
Android backup is off. Nothing the app logs contains stream addresses, user names, passwords,
tokens or MAC addresses.

The app asks for three permissions: internet, network state, and Wi-Fi state (to show the TV's
address on the Add from phone screen).

## Build

The **Fire TV app** workflow runs the tests and builds the APK on every push that touches
`fire/`, and uploads it as the `tsrust-iptv-fire` artifact. To build it yourself you need JDK 21
and the Android SDK (platform 37.2, build-tools 37):

```sh
cd fire
./gradlew :core:test               # the JVM tests, no device needed
./gradlew :core:heapTest           # the Streaming index build of 200,000 titles in a 48 MB heap
./gradlew :app:testDebugUnitTest   # the app's JVM tests (navigation, looks, contrast)
./gradlew :app:assembleDebug       # a debug build, with the Streaming demo source (below)
./gradlew :app:assembleRelease     # writes app/build/outputs/apk/release/app-release.apk
```

`./gradlew :core:test --tests "*Xtream*"` runs only the matching tests. `:core:test` leaves the
heap test out because it needs a JVM of its own size; `./gradlew :core:check` runs both. The
release build is signed with the debug key, which is enough for sideloading; an update must be
signed with the same key, so keep `~/.android/debug.keystore` or uninstall first.

The release build goes through R8 (`app/proguard-rules.pro`), which drops what nothing uses and
optimises the rest across the app, `:core` and the libraries: one dex file of 5.5 MB where the
unshrunk build had three of 32.6 MB, and an APK of 3.9 MB instead of 13.7 MB. The debug build is
not shrunk. Names are kept, but R8 inlines methods and merges classes, so the class a stack trace
names can be another one. To read a trace from a release build exactly, keep
`app/build/outputs/mapping/release/mapping.txt` of the same build beside the APK and pass both
to `retrace` (in the SDK's `cmdline-tools`):

```sh
retrace app/build/outputs/mapping/release/mapping.txt trace.txt
```

### Checking a release build

R8 keeps only what it can see being used, so code reached by name alone can go missing without
a compile error and fail on the TV. No rule of the app's own is needed today: the libraries ship
theirs, and the app passes every JSON serializer explicitly and looks nothing up by name. After
a change to the build, to a library version, or to what is read and written as JSON, check
again:

```sh
./gradlew :app:assembleRelease
sh tools/check-release.sh
```

It reads the APK's dex and fails unless every `@Serializable` class of `:core` and `:app` has
its serializer and the companion that hands it out, the HLS and DASH sources the player loads by
name have the constructor it calls, the classes the manifest names exist, and nothing of the
debug build's demo code is in. `app/build/outputs/mapping/release/` also holds `usage.txt` (what
was removed), `seeds.txt` (what a rule kept) and `resources.txt` (the resources dropped); a
`missing_rules.txt` there means a library refers to classes the build does not have.

Then try it on a TV or the emulator, with `adb logcat` open: a `ClassNotFoundException`,
`NoSuchMethodError`, `NoSuchFieldError` or `SerializationException` is the mark of a missing
rule.

1. Install over a copy that has sources, favorites and resume points: all are still there
   (every `Store` file read back), and the catalog shows without a sync (the cache files).
2. Add a source and let it sync; open Home, Live TV, Guide, Movies, Series, Streaming, Search
   and Settings (the providers' parsers, the cache writers, the indexes, images through Coil and
   OkHttp).
3. Play from the Demo: the channels Demo Sports 1 HD (HLS with MPEG-TS segments) and Demo News
   FHD (HLS with fMP4 segments), and a movie. With a provider, also a plain MPEG-TS channel, a
   DASH address if it has one, and a channel with subtitles (the subtitle view).
4. In Movies, hold Down through the two-row poster grid: it must scroll by whole rows.
5. Open a Streaming service page of each look, and Font licenses in Settings: the fonts and
   the license texts load.
6. Sources, Add from phone: the QR code draws, and the page opens on a phone.
7. Parental controls: set a PIN, lock a category, unlock it.
8. A private install: push an import file and start the app (above).

### Streaming without an account (debug builds)

A debug build can show every Streaming service without anyone's sources. A release build has
neither of these: its copy of `DebugSources` is empty. Building with `-PidSuffix=.streaming`
installs the debug build beside the app you use, as `com.philly.tsrustiptv.tv.streaming`: use
that package before the slash in the commands below (the activity's class name stays
`com.philly.tsrustiptv.tv.MainActivity`).

- The Streaming demo source: about fifty categories named the way providers name them, with
  invented titles and posters drawn by the app. Its movies and episodes play the built-in Demo's
  public test streams, and it makes no other connection. Start the app once with the extra
  `--ez streamingDemo true` (or put an empty file named `streaming-demo` in the app's private
  `files` folder) and it is added and synced; delete it in Sources like any other source, and it
  stays deleted.
- The Streaming sample: made-up answers for every Streaming screen, read from no file or source,
  for looking at the screens' states. `--ez streamingSample true` turns it on and
  `--ez streamingSample false` off; without the extra the app keeps its current choice
  (`SAMPLE_DEFAULT` in `StreamingSample.kt` at start). `--es streamingSampleState <state>` picks
  a state such as `wall-loading`, `wall-empty`, `loading:<service>` or `empty:<service>` (a
  service id such as `netflix`); `StreamingSample.state` lists them all. Sample titles cannot
  play.

```sh
adb shell am start -n com.philly.tsrustiptv.tv/com.philly.tsrustiptv.tv.MainActivity --ez streamingDemo true
adb shell am force-stop com.philly.tsrustiptv.tv
adb shell am start -n com.philly.tsrustiptv.tv/com.philly.tsrustiptv.tv.MainActivity --ez streamingSample true --es streamingSampleState loading:netflix
```

The extras are read when the activity starts or receives a new launch; stop the app first when a
sample state should apply to screens already open.

## Install on a Fire TV (sideload)

1. **Turn on ADB debugging.** On the Fire TV open Settings, My Fire TV, About, and press Select
   on the device name seven times to show Developer options. In Developer options turn on ADB
   debugging. The TV's address is under About, Network.
2. **Install.** On a computer on the same network, with the Android SDK (`ANDROID_HOME` set, or
   Android Studio's own SDK folder for the PowerShell script):

   ```sh
   sh tools/install.sh app/build/outputs/apk/release/app-release.apk <tv address>:5555
   ```

   ```powershell
   tools\install.ps1 app\build\outputs\apk\release\app-release.apk <tv address>:5555
   ```

   Accept the prompt on the TV the first time, then run it again. The script connects, installs
   over the copy on the TV (`adb install -r`), has the TV compile the app, and prints what the
   TV now holds, which should read `status=speed`.

3. The app appears under Your Apps as Tsrust IPTV. For a private install, push the import file
   (above) before the first start.

Why a script and not `adb install`: a sideloaded app is not compiled. It starts on the
interpreter, the TV compiles the parts it saw used only on some later night while it idles, and
every update throws that away. So after a plain install the app's own code runs slower than it
needs to, most of all while a list scrolls (measured below). `cmd package compile`, which the
script runs, does that work at install time. It works for the adb shell user from Android 7, so on
Fire OS 6, 7 and 8; if a TV refuses it, the script says so and the app still runs, interpreted.

The script compiles everything (`-m speed`). On the Android TV emulator that cut the app's own
work per frame while scrolling to a third (the poster grid's 90th percentile went from 25.9 ms to
5.5 ms) and needed no start of the app first. It did not shorten the start or the opening of a
screen there: the first frame of a cold start came after 325 ms instead of 266 ms, Home stood
still after 1.4 s instead of 1.5 s, and a screen opened at most a tenth sooner. Compiled code
takes memory: 45 MB on the unshrunk build measured then, and about a sixth of that on the shrunk
one by the size of its dex (an estimate, not yet measured), which a 2 GB Stick has room for. A
third argument, `speed-profile`, compiles only what the baseline profile names instead: the app's
own rules in `app/src/main/baseline-prof.txt` (the app, `:core`, and the serialization, coroutine,
OkHttp, Okio, Coil and player code they run through) and the rules Compose and the other androidx
libraries ship. That is less code in memory, and whatever the profile misses stays interpreted
until it has run often. In that mode the script first has the app write its profile where the TV's
compiler reads it, and stops when the app does not answer that it did: without the profile a TV up
to Fire OS 8 compiles nothing and still reports `speed-profile`. On the emulator, with the profile
of one walk through the app, it gave the shortest cold start of the three (first frame after 256
ms, Home still after 1.3 s); scrolling was not measured under it. It is also what the TV uses by
itself when it compiles in the background, after a Fire OS update or an install made without the
script, which is why the profile is in the APK either way.

## How it fits together

- `core/`: plain Kotlin with no Android imports, tested on the JVM. Providers (`Xtream.kt`,
  `Stalker.kt`, `M3u*.kt`), the catalog worker (`Catalog.kt`), storage (`Store.kt`, `Cache.kt`),
  the guide (`Epg*.kt`, `Xmltv.kt`), parental rules, and the rules each screen shares
  (`Live.kt`, `Vod.kt`, `Home.kt`, `PlayerLogic.kt`). Streaming's rules and index are there too:
  service detection (`ServiceDetect.kt`, `ServiceLanguage.kt`), title cleaning and merging
  (`TitleRules.kt`, `TitleMerge.kt`), the rows (`ServiceRows.kt`), and the index built from the
  cache (`StreamingBuild.kt`, `StreamingIndex.kt`), which never calls a provider.
- `Catalog` is the one worker that talks to providers, one request at a time, because IPTV
  panels count every open request against the account's connection limit. Guide downloads go
  through `EpgService`, one at a time, and the player holds at most one stream.
- `app/`: the Android app. `App.kt` builds the object graph, `ui/Shell.kt` and `ui/Nav.kt` are
  the router (screen stack, menu, dialogs, player layer, key hints), `ui/<area>/` holds each
  screen, `ui/widgets/` the shared pieces, and `player/` the ExoPlayer engine and the player
  screen with its relay fallback. `ui/streaming/` holds the Streaming screens, with each
  service's look as data in `ui/streaming/looks/`.
