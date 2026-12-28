# Changelog

Notable changes to Tsrust IPTV. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

0.1.0 and 0.2.0 were never tagged or published; they are versions the app reported, and their entries match what its What's new dialog says about them (`src/features/onboarding/notes.ts`). 0.3.0 is the first release built from a tag. The release workflow uses the section whose heading matches the tag as the release notes, so move the Unreleased entries under a version heading before tagging.

## [Unreleased]

### Added

- Faster movie and episode downloads. A file can now get close to your line's speed instead of one provider connection's:
  - When another of your sources has a byte-identical copy of the movie or episode, the download draws on both accounts at once. Copies are checked by exact size and by comparing three samples of their bytes, and every place where two connections' bytes meet is compared again while the file downloads, so a finished file never mixes two versions.
  - A provider that sends no ETag or Last-Modified can now be split over several connections. Before, those files always downloaded on one connection.
  - The app tests, only during a large download with nothing playing from that source, whether the panel really allows more connections than the account reports, and uses what it learns. A finished test is repeated at most once a week per source, an interrupted one after 10 minutes, and a learned number the provider later refuses is lowered at once. The test only opens connections, never downloads anything over them, and skips downloads under a speed limit or on a source set to one connection.
  - When a queued episode's source is busy, the next one starts on another account that has an identical copy, so a season downloads several episodes at a time.
  - Up to 8 connections per file (it was 4). A connection is added only while it still raises the total speed, and one that falls far behind the others is replaced.
- Each running download shows how many connections and sources it uses ("4 connections · 3 sources"), and "Speed details" in its menu opens a breakdown: speed per source and per connection, each source's connection limit, one sentence saying what limits the speed (for example "Provider caps each connection at about 6.1 MB/s"), and recent changes such as a source leaving the download or a fall back to one connection. The Downloads page shows the total speed over the last minute.
- Settings > Downloads gains Max connections per file (Auto, or 1 to 8), Use other sources to speed up downloads (on), Allow equivalent copies (off: lets a busy download start from another source's copy with the same quality and format, which may be a different file from the one you picked), and Connection tests: a switch per Xtream and Stalker source, what the last test found (the tested number when it beats the account's, the account reports none, or the test reached the cap), and Forget result. Turning Use other sources off applies to running downloads at once, and disables and unticks Allow equivalent copies until it is back on, keeping your choice.
- A Streaming page, in the top bar after Shows and on phones under More, with a tab for each of twelve services your playlists carry: Netflix, Disney+, Apple TV+, Prime Video, HBO Max, Hulu, Paramount+, Peacock, Showtime, Discovery+, Crunchyroll and Viaplay. See the user guide's Streaming section.
  - A tab is filled from the movie, series and live groups whose names carry the service's name, across all your sources. Look-alikes stay out ("PARAMOUNT PICTURES", "TURKISH ATV SERIES", SkyShowtime), and Marvel, Pixar, Star Wars and National Geographic groups count as Disney+. A title in several playlists shows once and plays from the preferred copy: English or untagged groups first, a plain copy before a 4K one, then the source higher on the Sources page.
  - Opening a tab hands the window to the service: the app's top bar steps aside and the service's own top bar, colours, open-licensed type, drawn wordmark, banner, rows, cards and motion take over, with a short entrance animation the first time in a session. Exit or Esc returns to the page you came from. On phones the tab has its own bottom bar.
  - Each tab has Home, Series, Movies, My List and a search of its own. Home has a rotating banner (with TMDB backdrops when TMDB is on), Continue watching, My List, new and top-rated rows, rows for kids, documentaries, anime, 4K and the like, recent years, and the service's live channels. Disney+ shows its brands as tiles. See all opens a sortable grid.
  - A title opened from a tab keeps the tab's look on its page, and a press on the strip of what plays returns to it there.
  - A language menu per tab (English, All languages, or one of the tab's group languages), and a "Groups in this tab" sheet that leaves a group out of the tab without touching Movies, Series or Live TV.
  - Every page of a tab has its own address, so a reload returns to it; a saved address that names no known service opens the usual start page instead.
  - Settings > Streaming: show or hide the page, hide and reorder tabs, the entrance animation, banner motion, and Trailers in banners (off by default; it needs TMDB and uses YouTube's privacy-enhanced player). Reduced motion turns the animation and banner motion off.
  - Keys: Alt+Shift+S opens Streaming, 1 to 9 and 0 open a tab, the arrows move along and between rows, and Esc leaves. The command palette lists Streaming and each tab.

### Changed

- The Windows app uses much less memory. Measured on a library of 564,000 items:
  - Minimized for 20 seconds, it closes its page and keeps about 1 MB (200 MB before). Restoring the window shows the page where it was. Downloads, recordings, reminders, refreshes and the phone remote go on meanwhile.
  - While a video plays in the full window or in full screen, the page closes too and the player's controls are drawn natively. They look and work the same. What needs the page (channel lists, subtitles, the guide, search) opens it over the running video. Catch-up keeps the page open.
  - A movie or a live channel's rewind buffer is kept in a temporary file instead of memory (up to 650 MB before). It is deleted when playback stops, is capped at 20 GB for live TV, and is not used when the disk has less than 20 GB free. This also goes for movies in a separate mpv window.
  - Browsing takes 20 to 30 % less, and an untouched page about half.
- The Docker image gives memory back after use. After an evening of browsing a library of 380,000 items it held about 95 MB instead of 380, and a wall of 300 posters left it at about 45 MB instead of 210.
- A new interface, on every page:
  - The side menu is gone. The places are in a bar along the top of the window: Home, Live, Guide, Movies, Shows, Streaming, Game Day, Library and Search, with Sources and settings at the end. In a narrow window the bar closes up to icons; on phones the places are at the bottom. My List, Favorites, Channel lists, Recently watched, Downloads, My videos, Scheduled and Watch stats are tabs of Library, and Multi-view opens from Live, Game Day, the player and the command palette.
  - Pages open on a picture of what you can watch, and the app takes its colour from it. Settings > Look keeps one of six colours instead. The light theme is a bright room with white text instead of white pages.
  - Home has one thing to watch at the top, which stays until you pick another: it no longer turns by itself. What you left half-watched and your favorite channels share one row, Up next; On now is a compact grid; new movies and new shows have a row each.
  - Posters carry no words or buttons. Point at one and it opens in place, with the plot, Play and My List.
  - Play, Watch and Resume fill the window with the player, whose controls, channel list, episodes, sound and subtitles are made to be read from a sofa. When you leave it, what plays goes on in a strip along the bottom of the window, which replaces the floating mini player. Picture-in-picture is still there.
  - Live has a shelf of channels for each group, with a picture of what is on, or one dense list.
  - The Guide shows the programme you are on over the grid, with its picture, what it is about and its buttons.
  - Movies and Shows open on a title you have not started, over one row of filters and a wall of posters. A title's page has one row of buttons (Play or Resume, Start over, Trailer, My List, More), and episodes are a shelf of stills.
  - Search leads with the one best answer, then titles, channels and what is on.
  - To add a source, paste whatever your provider sent (a link, a login, the whole message) and the app finds the address, name and password in it, on your own computer.
  - Settings begin with the few most people change, and a search field finds the others.
  - The arrow keys and Enter are enough to get around and to play, so a remote control that sends them works too. Left and Right move along a row, Up and Down to the next, and Up from the top of a page to the bar.
  - A new app icon, and Geist as the app's typeface, which comes with the app.
- The Sports page is Game Day, and has a place in the bar. The game to watch is at the top with its score, every match-up has a card in the teams' own colours, and the page sorts them into on now, coming up and finished, by league and by day. Follow teams, turn scores off if you watch later, and put games side by side within the number of connections your provider allows. Home can show the day's games too: that is off by default, because it asks ESPN for scores while Home is open.
- The Fire TV app has the new interface too, made for a television and a remote:
  - The places are in a bar along the top, with Library among them. Pages open on a picture, the app takes its colour from it, and Geist is the typeface. In Settings > Appearance the seven themes became three (Dark, Light and OLED Black; the one you had is read as the nearest) and the accents are colours of the whole app, the first of them following the picture.
  - Home opens on up to six picks, one of them at the top until you choose another, over Up next, On now, new movies and new shows.
  - Live is a wall of channel cards with what is on, under the channel you are on and its preview. The Guide's grid has the whole width, with the programme you are on over it. In both, the groups are a row at the top instead of a column.
  - Movies and Shows are walls of posters under one row of categories, and a title's page is its picture with the words and buttons over it.
  - The Streaming services keep their own looks. Game Day is not in the Fire TV app.
- Movie and series names lose more of the provider's decoration, so the same title on two sources is more often recognised as one: a prefix with a plus sign (`D+ - `, `A+ - `, `DSC+ - `, `4K-D+ - `) comes off like `NF - ` does, and a year written as `Title - 2019` counts as the year when tags follow it (`Title - 2019 [MULTI-SUB]`). Titles of a source already imported change at its next refresh.
- Downloads write to disk in 1 MiB blocks through one writer instead of each connection writing on its own.
- A split download starts its extra connections as soon as the provider's first answer shows that ranges work, instead of a second later, and the next queued download's link is fetched while the current one runs.
- Refreshing a playlist or an Xtream or Stalker source of which only a few entries changed no longer rewrites its whole catalog. The new list is compared with the stored one first, and only the difference is saved, so marking a favorite or hiding a group during the refresh of a large source no longer waits for seconds, and far less is written to disk. The first time a refresh adds an entry in the middle of a large list, that list is still rewritten once.
- Faster channel changes in the built-in player: MPEG-TS and HLS streams reuse a ready worker instead of starting a new one on each zap.
- The All channels list of a large source opens faster: its total comes from the stored group counts instead of counting every channel on each page.
- With parental controls on, the Streaming page opens faster after you lock or unlock a single movie or show in a large library: only that title is updated instead of every title of the services its source feeds.
- Searching inside a group or category of a large library no longer goes through every match of the word in the whole library.
- Guide search is much faster on large libraries, also right after a guide update: it reads only the channels its hits belong to and stops once the page of results is settled. The search index is rebuilt once at the first start after updating; until a rebuild finishes, searches still answer, more slowly.
- After a guide update, matching channels to the guide by name takes much less work when their names are spelled a little differently there or are not in it. The matches are the same as before.
- Search on a very large library stays quick after you rename a channel. One renamed channel made every search read the whole catalog. Looking up a channel's copies on your other sources, once for each channel you open, reads only the channels with that name.
- With many renamed channels, Live's Favorites and Recently watched, the channel pickers and the player's channel list get their rows faster.
- A guide refresh no longer holds up other changes while it rebuilds the search index: marking a favorite or saving a setting during a rebuild waits a few hundredths of a second instead of up to two seconds.
- A TV guide that arrives unchanged is no longer imported again. Some servers send the whole file at each refresh even when nothing in it is new; the app now recognises the same file and keeps the stored guide, only removing programmes that ended two days ago.
- A guide refresh writes only the programmes that changed, so on a large guide a favorite or setting saved meanwhile waits a fraction of the time it did.
- A cold start opens the startup page directly, with the window frame and the page appearing together instead of one after the other.
- The now/next lookups read less per request.
- Scrolling and opening pages take less work, most noticeably on slow computers: a row of posters or channels coming into view no longer makes the browser restyle the whole page.
- Marking a season or a whole show watched or unwatched, and its Undo, is one request instead of one per episode, so it no longer takes seconds in a browser far from the server. All of it is saved or none of it: a lost connection no longer leaves a show half marked, or half undone.
- Guide data is read faster, most of all when several reads run at once: Game Day on a large playlist, or several people on one server. The database no longer prepares the same statements again for every channel.
- The TV guide scrolls more smoothly: its channel column, programme titles and time labels are pinned only while the grid moves sideways.
- Going Back to a large grid no longer freezes the window while the page renders, and Home draws its first screen before the rest on a cold start.
- Home with many channel lists opens faster: a list's cards are drawn when its row is on screen or close to it, instead of all at once.
- A channel change redraws far less of the player and the Live page.
- Xtream syncs decode their lists in one pass and use less memory, and a large catalog refresh rebuilds the title search index in one go.
- The web UI shows Home sooner on a cold load: the command palette, the shortcut overlay and Home's card menus load on first use, and the settings and sources are requested while the app's code downloads.
- In the browser, a long HLS film, catch-up programme or rewind window starts sooner on a slow connection: the server compresses the playlists it rewrites, to an eighth of their size or less. Video itself is passed on as before.
- The channel logos on the Scheduled page and on the recordings in My Videos come in one request instead of one per channel, so they show sooner over a slow connection.
- Typing in search stays responsive while results narrow, and Live's group list, the guide toolbar and Sports cards no longer redraw when nothing in them changed.
- On a large library, a search that finds nothing, or only finds its text inside words, no longer tests every title.
- Release builds compile the core and its parsing, compression and image code for speed; the server binary grows from about 18.4 MB to 21.1 MB.
- CI and release workflows use the Node 24 versions of their GitHub actions, so their runs no longer warn that Node 20 is deprecated.
- A UI and UX pass over every screen (November 2026 audit, three rounds of fixes) covering desktop, touch tablets and phones, light and dark themes and all 19 languages:
  - Channel names read one way across the app: the name first and the provider's place tag after it, quiet ("ESPN HD US"), in Live TV, the guide, Home, Search, Sports, the player, Multi-view and the library. Screen readers hear "ESPN HD (US)" instead of spelling out "US| ESPN HD"; tooltips keep the provider's name. Group names in pickers follow the same rule, and a provider's "##### ALL CHANNELS #####" heading rows show as quiet captions you cannot play.
  - The TV guide wraps long channel names onto two lines, adds Live TV's region picker to its group menu, puts the phone zoom button in the ruler's corner and announces the time window only after a jump, not on every scroll.
  - The player's options and right-click menus fit the window at every size, focus lands in the player when a movie starts, and Tab stays inside its controls in Fill window.
  - Home, Search, Movies and Series: clearer category picker with counts, decade chips that move to their own row instead of being cut, readable language names, shorter tile captions in long languages, and "Open in TV guide" on Home's channel menus.
  - Settings, sources, favorites, lists and downloads: keyboard menus on library rows (Shift+F10), focus that moves somewhere sensible after removing the last item or a failed retry, a settings navigation that fits long language names, and one spelling of "Cancelled".
  - Smaller downloads before first render on most pages (Home about 13 kB less).

### Fixed

- Posters and logos come back about half a minute after their host had a short outage (dropped or refused connections, or a 502, 503 or 504 answer). The app kept refusing them for 10 minutes, also after a reload, which left a wall of name tiles where the browser cannot load a picture itself, such as an `https` page with `http` artwork. A host that stays down is asked with one picture at a time, ever less often, up to every 10 minutes.
- Live channels in mpv (embedded or external) freeze far less often. mpv now keeps about 3 seconds of the stream buffered, before it starts and after a stall, instead of playing right at the live edge, where every delivery hiccup froze the picture. A live stream that is refilling that buffer is no longer reloaded after 5 seconds, which threw away what had arrived.
- Live tiles in Multiview freeze less: an MPEG-TS tile waits for about 3 seconds of stream before it starts and after a stall, and each stall is written to the app log.
- The search box no longer drops letters typed quickly on a slow machine.
- Quick presses of an arrow key on a slider in Settings all count, and a switch pressed twice no longer flips back in between, also when the app runs over a network: the server's news of one change no longer undoes the next one on screen.
- In parental Ask mode, locked channels' programme titles no longer show for a moment while the lock list loads, in the Live list, the guide ribbon, the channel menu header, the idle card and custom lists.
- The TV guide no longer asks for its programme data twice when opened in the half hour after 00:00, 06:00, 12:00 or 18:00 UTC, and the data fetched ahead for a return to the guide covers the hours it opens on.
- A wrong-PIN lockout counts from the moment the app answers, also when the check waited behind a database write, so it no longer ends early by that wait. A PIN that waited past the end of a lockout is checked instead of refused.
- In server mode, scheduling an HLS or DASH channel or adding it as a series says that the server records only plain HTTP streams, in your language, instead of a generic "unsupported" error.
- On a server with one or two CPU cores, loading the channel list or the full guide of a large Stalker portal no longer holds up every stream and page meanwhile.
- A source removed while a Stalker portal login, a download connection test, an import or a download check was finishing no longer gets its saved session, connection limit or other data written back.
- My Videos no longer keeps the channel of a removed recording's file forever: it is forgotten when the file is deleted or found gone, or when its source is removed, so a later file at the same path is no longer hidden in Hide mode.
- Adding a table no longer locks earlier builds out of your data. A migration that only adds a table is recorded apart from the others, so a build that predates it still opens the database; until now, the table for removed recordings' channels made earlier builds refuse it as data from a newer version.
- serde_json is updated to 1.0.157 for RUSTSEC-2026-0649 and RUSTSEC-2026-0650, where crafted JSON could get past its nesting limit and overflow the stack, or come out of a RawValue as more than one value.
- Esc closes the player at the first press right after Watch or Play opened it. A hint could come up on a player button that happened to be under the resting mouse, and took that press. A hint now waits until the mouse moves when a press has just opened the button under it.
- A Streaming tab left open no longer draws frames for ever. The slow drift of the banner's picture holds still where it is when nobody is there (the slides rest, or nothing is pressed or moved for 90 seconds on a banner that stays on one title) and while the window is unfocused, and goes on from there when you come back. It also no longer starts over after a hidden window is shown again.
- Movie, series and Streaming cards show their title after 2 seconds, or at once when a picture's first address fails, while the picture is still loading. When a provider's image host was dead they stayed blank and nameless for over two minutes. A slow picture still arrives and takes the title's place.
- If the app stopped while the Streaming page was taking in a new order of your sources, a title could keep showing its copy from the old order. The next visit now finishes the job.

## [0.3.0] - 2026-10-29

The first public release: the redesign, Sports, more catch-up and guide work, fixes that followed the October 2026 audits, and what a public release needs, including a macOS app and a licence.

### Added

- Tsrust IPTV is released under the MIT licence (`LICENSE`). The installers and the Docker image include it.
- A macOS app: each release has a disk image for Apple silicon and Intel Macs, for macOS 11 or later with Safari 16.4 or later. It is not signed with an Apple Developer ID or notarized, so macOS blocks the first open until you allow it; the README's macOS section shows how. Embedded mpv on macOS uses mpv from Homebrew.
- Release builds from version tags: the Windows installer and the macOS disk image on a draft GitHub Release, and the server image for amd64 and arm64 on `ghcr.io/philly0105/tsrust-iptv`.
- `THIRD_PARTY_NOTICES.md` with the licences of the bundled npm packages and Rust crates and IPTVnator's MIT notice. It ships with each release, in the Windows installer, the macOS app and the Docker image.
- A Docker Compose setup in `deploy/` that puts Caddy in front of the server for HTTPS and a password.
- CI checks for dependency advisories and licences (cargo-deny), the minimum Rust version, the Docker image, the desktop release build, the macOS app and disk image, and the Playwright suite.
- A user guide, a contributing guide and a security policy.
- A quality filter for live TV: the button next to the channel search hides channels whose name marks a lower quality than the one you pick (HD, Full HD or 4K), and can hide channels with no quality in their name too. The guide, search, zapping, number entry, favorites, recently watched, custom lists and the phone remote follow it. Radio is never filtered.
- A Sports page (in the side rail, and under More on phones) with NFL, college football, NBA and MLB games from a week ago to a week ahead: live scores, results and start times from ESPN's public scoreboard, and the channels of your sources that carry each game, with Watch while it is on, Replay from the channel's catch-up archive afterwards and Record before it starts. Streams are matched from channel names, the TV guide and the networks ESPN lists, so a game can be missed or matched to another regional broadcast.
- Catch-up: download a past programme from the guide and play it while it is still downloading, copy a programme's catch-up link from the guide or a channel's menu, and open past programmes in mpv or VLC. Catch-up playback follows the programme it plays in the guide, Live TV and the archive, and resumes where you stopped, also after a restart.
- A download speed limit on the Downloads page: a default for each download, and a limit of its own for any one download. Changes apply to running downloads. The default is unlimited.
- A player for each kind of content: in the desktop app, Settings > Playback > Player has rows for Live TV, Catch-up TV, and Movies and series. Each row uses the player chosen before until you pick one for it. A browser has only the built-in player.
- Window fill: the player can fill the app's window without going fullscreen, from its controls, the video's menu or a shortcut.

### Changed

- New visual design. Dark, light and OLED themes get new colours; panels have quieter outlines; the selected item is a neutral fill with a tuning-tick marker instead of an amber wash; primary buttons, switches and checkboxes are bright amber with dark text in the light theme; LIVE pills and destructive buttons are solid. The light and OLED themes now get their own shadows; before, they showed the dark theme's.
- The app ships its own fonts, Inter and Barlow Semi Condensed (for channel numbers, clocks and LIVE pills), so the browser and the installed web app use the same type on every system instead of whatever font the system has.
- One brand mark, an amber tuning dial, for the app, installer, tray, favicon and web icons. The web app shows a splash while it loads, the browser bar follows the app theme, and the installed web app has shortcuts to the TV guide, Search and Favorites.
- Switches, checkboxes, radio buttons and segmented choices look and behave the same on every screen. Icon buttons show themed tooltips with their shortcut keys instead of the browser's title box. On touch screens buttons and menu items are at least 44 px. Dialogs, menus, drawers and toasts animate out as well as in.
- Settings, Sources, the library pages, My List, Stats, Scheduled and the archive line their content up with the page title at every window width.
- Navigation: the side rail is grouped into Watch, Library and Sources; Library folds away, and each source remembers whether it is open. Live TV, Movies and Series are at the top of the rail and open the source you are on, or the one you used last. The header has one search box in the same place on every page, and "Search everything" opens the command palette. On phones a tab bar at the bottom (Home, Live TV, Guide, Search and More) replaces the side rail, and the mini player and notifications stay above it. In the browser, a strip under the header says when the server can't be reached and when it is back.
- Home: a rotating hero of what to continue and what is new, an On now rail, and Get started tiles while the page fills. A first run shows a welcome with the three kinds of source and Import a backup; the first source added from it opens on its channels (or its movies or series when it has no channels).
- Sources: each card shows the source's mark, status and counts, with Refresh and Edit at hand and the rest in a menu. With three or more sources the list can be sorted and filtered. Pasted and uploaded playlists can be re-imported from their card, and saving new connection details refreshes the source at once. On phones the add and edit dialogs and Sort and filter open as bottom sheets.
- The first-run tour is one card that points out search and the command palette; Show me around on it gives the full tour.
- Settings: sections are grouped in a side list (a list of sections on phones), and rows moved to where people look for them: poster size and the Home screen rails to Appearance, the recordings folder to Recording, and the image cache and Reset settings to Backup and storage.
- Live TV and the guide: Favorites and Recently watched sit at the top of each source's groups, a group's menu adds the whole group to a list, a list page has Add channels, and typing a channel number in the guide jumps to its row. The guide has a preview band and colours programmes by genre. Archive is now called Catch-up, and it plays in a full player on its page.
- Player: a quieter control bar with less-used commands in its menu, an error screen whose buttons fit the failure (try another source, edit the source, play as HLS, open in MPV or VLC), and the channel's monogram when it has no logo.
- Movies, series and the library: a source's Movies and Series pages open with rails and category chips, grids have a Filters panel, detail pages have a full-width hero, search has Top results, My List opens as posters with a list view, and My Videos has a Recordings section.
- Ctrl+R opens Recently watched only in the desktop app; in a browser it reloads the page again.
- In the desktop app the window's title bar follows the app's theme.
- Rust 1.90 is the minimum version (`rust-version` in Cargo.toml). The locked Tauri 2.12 crates need it.
- The installer no longer names a licence in its copyright line.
- Sports is simpler to use: the league tabs, the day strip and the filters sit together at the top, each league tab counts the day's games and marks one that is on, and the page shows Live now, Upcoming and Final with each game once. A card shows the best stream with its action, and Show all for the rest. The search field finds teams and networks, "With streams" hides games no channel was found for, and a card's menu follows a team (then "My teams" shows only their games), opens ESPN's Gamecast, and puts a live game on the multi-view wall.
- Sports finds channels better: team channels ("NBA: Boston Celtics") and network slots ("NCAAF 04: ABC") match their games, a TV service's lineup channel counts as the network it carries ("US: SLING MLB NETWORK"), and a broadcast network's local stations match only the games of their own market, so a FOX game no longer lists every FOX station. It also reads only the groups that can carry the four leagues' games, which on one big account cut the channels it reads from about 22,000 to 7,000.
- Sports lists fewer wrong streams and puts the best one first. A TV station's news stream and its copies on free streaming services (the Prime Video and Roku channels some providers carry), E!, ESPN's Ocho and other channels filed under a network no longer count as the network that carries a game, and a college slot channel ("NCAAF 06: FOX") no longer counts for another league's games. Feeds from abroad come last, the streams sure to show the game come before regional ones, and among them the higher quality the channel name gives comes first. A channel a provider lists twice under one name shows once. Each stream shows the quality its name gives (SD, 720p, 1080p or 4K), and a "1080p+" button on the page sets the Live TV quality filter to Full HD and up, or turns it off.
- More Sports matching fixes. A station's sister channel ("FOX 9+", "FOX 10 Xtra") no longer counts as the station, and a guide listing of a replay, or of another game of a playoff series, no longer counts as the game. A network with two of the league's games at the same time (the Big Ten Network on a college Saturday) is marked Regional for both. A game on a national network lists three of its local stations, not every copy of each, and a station of a namesake city (Portland, Maine for the Trail Blazers) no longer counts as the team's. Alternate broadcasts ("Performance View", "Above the Rim") and overflow channels follow the main feed.
- "8K EXCLUSIVE", which one provider writes on every event channel, no longer counts as a 4K tag, for the Live TV quality filter or on the Sports page.
- Live TV's group list has a region picker when most of a source's groups start with a country tag ("US| Sports", "UK: News").
- Channels and posters without artwork take their initials from the name, not from a country tag or a quality marker ("US| ESPN HD" shows ES, "ESPN2" E2).
- The guide scrolls and drags smoothly on large lineups, keeps the title of a programme that started earlier in view, and its toolbar shows the time span on screen. Gaps in XMLTV listings are filled from the Xtream account's own guide, and listings from several guide feeds are merged without duplicates.
- Seeking works in catch-up MPEG-TS archives, and their playback recovers after gaps in the stream.
- Xtream live channels start faster in the built-in player: the stream format has a new Auto setting, now the default, that plays them as MPEG-TS where the player can and as HLS in mpv, VLC and browsers that can't. Installs still on the old HLS default move to Auto; pick HLS in Settings > Playback to keep it.

### Fixed

- The mini player's Expand opens the playing channel's own page. Before, it could open the Live TV page of another source, whose guide strip then described the wrong channel.
- After a backup import, keyboard focus moves to the result. Before, it dropped to the top of the page.
- M3U movies play and download: the core now sends their stream address and request headers, which the player and the download queue were waiting for.
- M3U sources imported before series grouping are re-imported once at startup, pasted and uploaded playlists included, so their episodes appear as series.
- A parental lock or hidden flag on a movie group now also covers the series group made from it.
- The phone remote's channel list updates when live groups are hidden or shown and when English only changes.
- Movies and episodes stall less. The media proxy reads up to 32 MiB ahead and resumes a dropped provider connection inside the same response; the stall watchdog no longer reloads a video whose data is still arriving; HLS movies buffer 60 s ahead; embedded mpv buffers up to 120 s ahead for movies and episodes and accepts fractional resume positions.

## [0.2.0] - 2026-10-19

Loops 1 to 5 and the feature and performance audits of 2026-10-19.

### Added

- Series in playlists: M3U episodes are grouped into series with seasons, like those of Xtream and Stalker sources. Episodes are recognised by Xtream `/series/` addresses and by titles such as S01E02, 1x02 or Season 1 Episode 2.
- Find programmes: global search (Ctrl+F) has a Programmes tab and the command palette a guide group; a hit opens the guide at the programme.
- Guide and zapping: zoom the guide, show favorites or a custom list in it, shift guide times per source or per channel, and zap through favorites in their order.
- Picture and protected channels: aspect ratio, crop or zoom (and deinterlacing with mpv) in the player menu, and ClearKey-protected M3U channels in the built-in player.
- Easier source updates: new playlist URLs, Xtream accounts and Stalker portals refresh automatically, a pasted or uploaded playlist can be replaced in place, and Xtream accounts can send their own User-Agent, Referer and Origin.
- More to download and catch up on: whole seasons, M3U movies and past programmes. Catch-up works by the hour on channels without a guide.
- A better phone remote: play, pause, stop, back 10 s and forward 30 s, and the channel list without opening Live TV first.
- Phones and touch screens: hide the sidebar on small screens, a smaller mini player, tap the video to show the controls, and a button that opens the channel list in fullscreen.
- Start maximized or fullscreen: Settings > General > Window at startup.

### Changed

- Clearer messages: errors lead with a translated explanation and a hint, with the raw message under Technical details; dates, numbers and key names follow the app language.
- Faster all round, most of all on large libraries: search, the guide, imports, zapping and long lists. The startup refresh waits 30 s and only imports stale sources; imports of unchanged Stalker catalogs and of M3U URLs that answer 304 keep the stored catalog; hls.js transmuxes in a worker; the code loaded at startup is smaller.
- In the browser, Settings offers only the built-in player, and the Docker image includes mpv so scheduled recordings work in server mode.
- Space, the arrow keys and Page Up / Page Down control the player only when it is on a page, fullscreen, in picture-in-picture or focused; otherwise they scroll and move through lists. Over a dialog the shortcuts stay off, apart from a few such as Esc, F11 and Lock now.

### Fixed

- Hundreds of fixes to imports, the guide, playback, recording, downloads and backups.
- Links that reloaded the same page, `iptv://` add links with a source type, and startup on a route whose source or list no longer exists.

## [0.1.0] - 2026-10-14

The first version: IPTVnator rebuilt on Tauri 2 with a Rust core.

### Added

- Sources: M3U and M3U8 playlists (URL, file or pasted text), Xtream Codes accounts and Stalker (Ministra) portals, with scheduled refresh and subscription expiry warnings.
- Live TV with an XMLTV guide, catch-up, failover to the same channel on another source, and audio and subtitle sync.
- Movies and series with resume, downloads with an offline library (My Videos), and optional details from TMDB.
- Playback in the built-in player, in mpv embedded in the window, or in mpv or VLC as external players.
- Scheduled recordings and guide reminders.
- A web remote, with QR pairing for phones on the local network.
- Backups in IPTVnator's playlist backup format, in both directions.
- 19 interface languages, and an English only setting that hides channels, movies and series whose name or category marks another language.
- Server mode: `iptv-server` serves the same interface to browsers as an installable web app, with a Dockerfile.
- Multi-view: up to four live channels at once; click a tile to give it the sound.
- Parental controls: lock channels, groups or titles behind a PIN, or hide them completely.
- My List: save movies and series from their poster and find them again on the dashboard.
- Your own channel lists, mixing channels from any source, and renaming or hiding single channels.
- Guide search and series recording: search programmes, jump to any day and time, and record every airing of a show.
- Subtitle files (.srt, .vtt, .ass) and subtitle size, colour, background and position.
- Sleep timer: stop playback after a set time or when the programme ends, with a fade.
- Browse by decade: filter movies and series by year and hide what you have already watched.
- Watch stats: viewing time per day and the top channels and titles.
- Looks: seven accent colours, an OLED black theme, compact density and interface size.
- Screenshots: S during playback saves the current frame as an image.
- Posters and logos are kept on disk, so grids load at once the next time.
