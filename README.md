<p align="center">
  <img src="docs/brand/mark.svg" width="88" height="88" alt="">
</p>

<h1 align="center">Tsrust IPTV</h1>

<p align="center">
  Watch your own M3U playlists, Xtream Codes accounts and Stalker portals on Windows, on a Mac or in a browser, with a full TV guide, movies and shows, live scores, recording and a phone remote.
</p>

<p align="center">
  <a href="https://github.com/philly0105/Rust-IPTV/releases/latest">Download for Windows and macOS</a>
  ·
  <a href="#run-the-server-with-docker">Run the server with Docker</a>
  ·
  <a href="docs/user-guide.md">User guide</a>
</p>

<p align="center">
  <a href="https://github.com/philly0105/Rust-IPTV/actions/workflows/ci.yml"><img src="https://github.com/philly0105/Rust-IPTV/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
</p>

![Home: one title over its own picture, with Resume and Details, more to watch beside it, and the Up next row under it](docs/screenshots/home.webp)

No channels, films or other content come with the app. It plays the sources you add.

## Download

### Windows

Get the `..._x64-setup.exe` installer from the [latest release](https://github.com/philly0105/Rust-IPTV/releases/latest) and run it. It installs for your user account only and needs no administrator rights. The app draws its window with Microsoft's WebView2 runtime, which Windows 11 includes; where it is missing, the installer downloads it.

The installer is not code-signed yet, so Windows SmartScreen may say "Windows protected your PC". Choose More info, then Run anyway.

Everything plays in the built-in player unless you choose another. To play inside the window with mpv, install mpv (WinGet, Scoop or Chocolatey), then go to Settings > Playback > Player and choose Embedded mpv in each row you want it for: Live TV, Catch-up TV, and Movies and shows. If the app can't find mpv, set its path in Settings > External players.

### macOS

Get the `..._universal.dmg` disk image from the [latest release](https://github.com/philly0105/Rust-IPTV/releases/latest), open it and drag Tsrust IPTV to Applications. The same app runs on Apple silicon and Intel Macs, on macOS 11 Big Sur or later with Safari 16.4 or later (the app's window uses the same engine as Safari).

The app is not signed with an Apple Developer ID or notarized yet, so the first time you open it macOS says it can't verify the app and won't open it. Close the message, open System Settings > Privacy & Security, scroll down to Security, choose Open Anyway next to the message about Tsrust IPTV (it stays there for about an hour), and confirm with your password. On macOS 11 and 12, open System Preferences > Security & Privacy > General instead and click Open Anyway (or Control-click the app in Applications and choose Open). After that it opens like any other app. If macOS says instead that the app is damaged, run `xattr -dr com.apple.quarantine "/Applications/Tsrust IPTV.app"` in Terminal and open it again.

Everything plays in the built-in player unless you choose another. To play inside the window with mpv, install it with [Homebrew](https://brew.sh) (`brew install mpv`), then go to Settings > Playback > Player and choose Embedded mpv in each row you want it for: Live TV, Catch-up TV, and Movies and shows.

### Run the server with Docker

The server runs the same app for browsers, on amd64 and arm64:

```sh
docker run -d --name tsrust-iptv --restart unless-stopped \
  -p 127.0.0.1:7180:7180 -v tsrust-iptv-data:/data \
  ghcr.io/philly0105/tsrust-iptv:latest
```

Then open http://127.0.0.1:7180 on the same machine. To use it from phones, tablets and TVs, see [Self-hosting](#self-hosting).

## Quick start

1. Install the app, or start the container and open it in your browser.
2. Add a source: paste what your provider sent you (a playlist link, an Xtream login, a Stalker portal with its MAC address, or the whole message) and the app finds the address and login in it. Or choose an M3U file, or type the details yourself.
3. Open Live and pick a channel, or open the Guide. A card points out search and the command palette; Show me around on it shows you the places in the bar, the button that plays, and Search.

![The Sources page with an Xtream account, an M3U playlist and a Stalker portal: what each has, and the subscription and connections of the two accounts](docs/screenshots/sources.webp)

## What you can do

### Find something to watch

- Home opens on one thing to watch over its own picture, with your half-watched titles, your favorite channels and what is on right now under it.
- Point at a poster and it opens in place: what it is about, Play and My List.
- The app takes its colour from the picture on screen, or keeps the one you choose.

### Watch live TV and use the guide

- Zap with channel numbers, Page Up and Page Down, B for the last channel, and a history of the last ten.
- Browse the TV guide by day and time, zoom it, and search programme titles for the next 14 days. Xtream channels without XMLTV data show the provider's own now and next.
- Catch up on past programmes from a channel's archive, by programme or, without a guide, by the hour.
- When a channel stops working, the player switches to the same channel on another of your sources, with Undo.
- Favorites and Recently watched come first among each source's groups, in Live and Radio. Type a channel number in the guide to jump to its row.
- Make your own channel lists across sources, or add a whole group at once, and rename or hide channels without changing the provider's data.
- Hide channels below a picture quality, such as anything under 1080p, read from the provider's channel names.

![Live: the channel you watched last over its own picture, with Watch live and Start over, and your channels as cards under it](docs/screenshots/live.webp)

![The TV guide: the chosen programme with its picture on top, and the grid with the line for now under it](docs/screenshots/guide.webp)

### Follow your teams on Game Day

- NFL, college football, NBA and MLB games from a week ago to a week ahead, with scores from ESPN. The game to watch is at the top with its score, the others sort into on now, coming up and finished.
- Each game names the channels of yours that carry it, found by channel name, the guide and the TV network.
- Find a team, follow your teams, and turn the scores off if you watch later.
- Watch a game live, replay it from a channel's archive, record it, or put several games side by side in multi-view.

![Game Day: a live game with its score over the picture, the other games on now beside it, and match-up cards in the teams' colours](docs/screenshots/game-day.webp)

### Watch movies and shows

- Pick up where you stopped; an Up next card starts the next episode.
- Filter by decade or year, tick off what you watched, and hide it.
- Episodes in M3U playlists are grouped into series and seasons, like Xtream and Stalker series.
- With your own TMDB API key, detail pages show plots, cast, trailers, ratings and similar titles.
- Browse by streaming service on the Streaming page: a tab for each of twelve services your playlists' groups are named after (Netflix, Disney+, Prime Video, HBO Max and eight more), each drawn in that service's style, with all your sources merged and a title in several playlists shown once.

![A movie's page: the title over its own picture, with Resume, Start over and My List, and more like it below](docs/screenshots/movie-detail.webp)

### Control playback

- The built-in player handles HLS, MPEG-TS and DASH, including ClearKey-protected M3U channels. In the desktop app, mpv can play inside the window, and mpv or VLC can run as external players.
- Set aspect ratio, crop and zoom; load subtitle files and style them; shift subtitles in 100 ms steps (audio too, with embedded mpv); see the stream's codecs and bitrates.
- A sleep timer that fades out, picture-in-picture, and screenshots with S.

### Keep a library

- My List for movies and shows to watch later, favorites, and recently watched.
- Download movies, episodes, whole seasons and past programmes, and watch them offline in My Videos.
- Watch stats: time watched per day and your most watched channels and titles, kept on your device.
- Backups in IPTVnator's format, so you can bring your playlists, favorites and positions over from IPTVnator.

### Watch several channels at once

Multi-view plays two to four live channels side by side, all the same size or one large and the others small. Only the tile you choose has sound, and the page warns when a source allows fewer connections than you have tiles.

### Record and get reminded

Record a programme or a whole series from the guide, or the next 30 minutes to 3 hours of a channel. Recordings run without the player, with padding and retries, whenever the app is running, also from the tray. A few minutes before a programme you asked to be reminded of, the app shows a message with a button to watch it; the desktop app also shows a system notification.

### Use a remote or a phone

- A web remote in another browser tab, or on your phone after scanning a QR code in the desktop app: change channels, type a number, play, pause, seek and set the volume.
- On phones, a tab bar at the bottom (Home, Live, Guide, Search and More; a Streaming tab brings its own), a strip above it with what plays, and tap-to-show controls.
- The arrow keys and Enter are enough to get around and to play, so a remote control that sends them works too.

![Home on a phone, with the places at the bottom](docs/screenshots/phone.webp)

### Lock content and keep your data private

- Parental controls: a PIN locks groups, channels, movies and shows, and adult groups can be locked automatically. Locked content is either hidden or asks for the PIN.
- No telemetry and no account. See [Privacy](#privacy).

The interface is in 19 languages, has dark, true black and light themes, and works from the keyboard (Ctrl+K opens the command palette, `?` lists the shortcuts).

## Privacy

Tsrust IPTV has no telemetry, analytics, crash reporting, ads or account, and it does not check for updates. It connects to:

- Your providers: the playlist, guide and portal addresses you enter, and the streams, logos and posters they list. Xtream accounts send VLC's User-Agent unless you set your own request headers.
- TMDB, only after you turn it on in Settings > Posters and details with your own API key. TMDB then receives your key, your interface language, and the titles and years of the movies and series you open or point at and of those featured in a Streaming tab's banner, plus requests for its trending list. Posters and backdrops come from TMDB's image server.
- YouTube's privacy-enhanced player (youtube-nocookie.com), only when you play a trailer, or in a Streaming tab's banner when you turn on Trailers in banners in Settings > Streaming (off by default; it needs TMDB).
- ESPN, only while Game Day is open; also while Home is open if you turn on "Show today's games on Home" at the foot of Game Day (off by default). Both ask ESPN's public scoreboard (site.api.espn.com) for today's and yesterday's games in all four leagues, Game Day also for the day you pick and, when you search the week or choose your teams, for the days ahead. They ask again every 30 seconds while a game is on and less often otherwise, and not at all while the window is hidden or the player covers the page. Team logos come from ESPN's image server. In the browser these requests come from the browser, not the server.
- The Fire TV app (`fire/`) connects only to the sources you add on the TV; its built-in demo source, only when you add it, plays public test streams from Apple, Mux and Unified Streaming; with relay settings, only in a private install, it also connects to that relay, which you run yourself; while its Add from phone screen is open it serves a form on your local network (port 8888, behind a random code) ([fire/README.md](fire/README.md#privacy)).

Everything else stays on your computer or your server: sources and their logins, favorites, history, watch stats, settings, the image cache and the logs, in which secrets are redacted. By default, exports omit the separate Xtream and Stalker password fields and Stalker signature keys. Playlist and guide URLs, playlist contents, and Stalker MAC addresses remain and may contain credentials. Treat every backup as private.

## Self-hosting

`iptv-server` (the Docker image above) serves the interface to any browser and keeps your data in one volume. It has no login, and over plain `http://` on your network browsers turn off the install button, copy buttons and ClearKey playback. [deploy/](deploy/README.md) runs it behind Caddy with HTTPS and a password, for your home network or a public domain, in a few steps.

## Documentation

- [User guide](docs/user-guide.md): every feature, keyboard shortcuts, backups, troubleshooting
- [Deploying the server](deploy/README.md)
- [Changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)

## Development

The app is a Tauri 2 desktop shell and an axum web server around one Rust core, with a React and TypeScript interface. You need Rust 1.90 or newer and Node 24 with pnpm 10 (`corepack enable`). The desktop app builds on Windows and macOS; the core and server also build on Linux. For embedded mpv on macOS, install mpv with Homebrew (`brew install mpv`) before starting the desktop app.

```sh
pnpm install
pnpm tauri:dev   # the desktop app with hot reload
pnpm mock        # sample Xtream, Stalker, M3U and XMLTV sources on port 7290
pnpm check       # typecheck, unit tests, cargo test, clippy and rustfmt
```

On macOS, `pnpm tauri build` creates a disk image of the ad-hoc signed app in `target/release/bundle/dmg/`, and `pnpm tauri build --bundles app --no-sign` an unsigned app in `target/release/bundle/macos/`. Embedded mpv uses the system `libmpv`, so install mpv on the Mac that runs the app.

[CONTRIBUTING.md](CONTRIBUTING.md) covers every command, the end-to-end and screenshot tooling, CI, style and releases.

## Credits

Tsrust IPTV was rebuilt from [IPTVnator](https://github.com/4gray/iptvnator) by 4gray. IPTVnator's copyright and MIT licence notice is in [NOTICE](NOTICE), which the Windows installer puts beside the app, the macOS app keeps inside it (`Contents/Resources`) and the Docker image keeps in `/usr/share/doc/tsrust-iptv/`. Each release also includes `THIRD_PARTY_NOTICES.md` with the licences of IPTVnator and of the npm packages and Rust crates the app is built from.

This product uses the TMDB API but is not endorsed or certified by TMDB.

## Licence

Tsrust IPTV is released under the [MIT licence](LICENSE). The installers and the Docker image include it.
