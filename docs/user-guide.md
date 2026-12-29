# Tsrust IPTV user guide

This guide covers the desktop app for Windows and macOS and the same interface in a browser (server mode). Where the two differ, the section says so. On macOS, press Cmd (⌘) wherever this guide says Ctrl. For installing, see the [README](../README.md#download). For running the server for other devices, see [deploy/README.md](../deploy/README.md).

## Contents

- [Getting started](#getting-started)
- [Finding your way around](#finding-your-way-around)
- [Sources](#sources)
- [Live TV](#live-tv)
- [TV guide](#tv-guide)
- [Catch-up](#catch-up)
- [Game Day](#game-day)
- [Streaming](#streaming)
- [Movies and shows](#movies-and-shows)
- [The player](#the-player)
- [Picture-in-picture](#picture-in-picture)
- [Multi-view](#multi-view)
- [Recording and reminders](#recording-and-reminders)
- [Downloads](#downloads)
- [My List, favorites, channel lists and watch stats](#my-list-favorites-channel-lists-and-watch-stats)
- [Parental controls](#parental-controls)
- [Remote control](#remote-control)
- [Phones and touch screens](#phones-and-touch-screens)
- [Appearance, language and startup](#appearance-language-and-startup)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Movie and show details from TMDB](#movie-and-show-details-from-tmdb)
- [Backups and migrating from IPTVnator](#backups-and-migrating-from-iptvnator)
- [Using it in a browser (server mode)](#using-it-in-a-browser-server-mode)
- [Your data](#your-data)
- [Troubleshooting](#troubleshooting)

## Getting started

No channels or other content come with the app. Add a source first:

- An M3U or M3U8 playlist: a URL, a file, or the playlist text pasted in.
- An Xtream Codes account: server URL, username and password. Pasting a full `get.php` link fills in the fields for you.
- A Stalker (Ministra) portal: the portal address ending in `/c/` and the MAC address registered with your provider.

On first start, Home has one box for all three. Paste what your provider sent you: a link, a login, or the whole message. You can also drop a playlist file on it, or pick one with "Choose file". The app says what it found and asks for what is missing; "Add source" then imports it. Until you press "Add source", what you pasted stays in this window and is sent nowhere. "Enter the details myself" opens a form instead, with a tab for each kind.

Once the first source has imported, the app opens its live channels (or its movies or shows if it has no channels), and a card points out search and the command palette. "Got it" closes it; "Show me around" turns it into three steps over Home: the places, the white button that plays, and Search ("Next", "Back", "Skip tour"; Esc skips). After an update, What's new lists what changed since the version you last used. Both show once; "Take the tour" and "What's new" in the command palette (Ctrl+K) and Settings > About open them again.

## Finding your way around

The places are in the bar along the top of the window: Home, Live, Guide, Movies, Shows, Streaming (when your playlists have groups named after a [streaming service](#streaming)), Game Day, Library and Search, with "Sources and settings" at the end. A place that none of your sources has anything for, such as Shows, is left out. On a phone the main ones are at the bottom; see [Phones and touch screens](#phones-and-touch-screens).

- Home has one thing to watch at the top, over its picture: what plays now, a title you left half-watched, a favorite channel, something you saved or something new. The small pictures beside it are more to watch now: press one, or go to it with Left and Right, to bring it up. The top never changes by itself, except to what you start to play.
  - Up next, right under it, has your half-watched titles and your favorite channels, taking turns.
  - On now has what your channels are showing this minute, each a press away: your own channels first, then others of the source you use most. The channels in Up next are not repeated there.
  - After them come the channel lists you put on Home, New movies, New shows, My List, the channels you watched last, and your favorite movies and shows.
  - Settings > Look chooses which of these Home shows. With Up next off, the top of the page offers no half-watched titles either.
  - "Show today's games on Home", at the foot of [Game Day](#game-day), adds a row of the day's games, those of the teams you follow first. While the switch is on, Home asks ESPN for the scores as Game Day does. It is off until you turn it on, and Home then asks ESPN for nothing.
- Library keeps what is yours, as tabs: My List, Favorites, Channel lists, Recently watched, Downloads, My videos, Scheduled and Watch stats.
- Point at a poster and it opens in place, with what the title is about, Play and My List. On a touch screen a tap opens its page, and a long press opens its menu.
- Watch, Play and Resume fill the window with the player. Esc, or Back, shows the page again, and what plays goes on in the strip along the bottom of the window. The strip has play and pause, the volume, picture-in-picture, "Full window" and Close; a press anywhere else on it opens the page of what plays.
- The app takes its colour from the picture on screen. To keep one colour, choose it in Settings > Look.
- The arrow keys alone reach everything, from a keyboard or from a remote control that sends them: they move to whatever is next to the item you are on, Enter opens it, and Esc goes back. Up from the top of a page leads to the bar.

## Sources

"Sources and settings" at the end of the top bar (on a phone, under Sources in More) opens the Sources page; Settings is the tab beside it. A dot on that button means that a source needs a look: its last refresh failed, or its subscription has ended or soon will.

- The box at the top adds a source, as on [first start](#getting-started).
- Each source says how many channels, movies and shows it has and when it was last updated. Press its name to open it.
- "Refresh", "Edit" and "Remove" are beside the name, and the menu after them has "Subscription details", "Hidden and renamed channels", "Move up" and "Move down". On a phone all of them are in that menu.
- The sources stand in the order you give them: drag one by the grip at its start, or press Alt+Up or Alt+Down on it. From three sources on you can also sort and filter the list; "Show all in your order" goes back to yours.

### Refreshing

- Auto refresh is on by default for new playlist URLs, Xtream accounts and Stalker portals. A pasted or uploaded playlist has no address to refetch: "Re-import" (and "Refresh all") imports the stored text again, and to update it, open the source's Edit dialog and paste the new playlist or choose a file. The channels are replaced in place, so favorites, history, positions, renames and locks stay with the channels that are still there. Saving new connection details (an address, a password, a MAC) in the Edit dialog refreshes the source at once.
- Sources with auto refresh on refresh in the background every 12 hours, also while the app is in the tray (Settings > General > "Check for new channels and titles": only at startup, or every 6, 12, 24 or 48 hours). At startup only sources more than a day old (or older than the chosen interval) refresh, about 30 s after launch. A source refreshes at most once at a time: a manual refresh of a source that is already refreshing waits for that refresh instead of starting another, Refresh all skips it, and a failing source retries later with a growing delay. Under "Updated", each source shows when its next refresh is due and when one last failed.
- An import or refresh can be cancelled while it runs. A cancelled run keeps the catalog the source had before, and a cancelled add leaves no source behind. "Refresh all", above the list once you have more than one source, has a Stop button.

### Account details

- Xtream accounts can send their own User-Agent, Referer and Origin (Request headers in the Add and Edit dialogs) instead of the VLC User-Agent the app uses by default. They go with the account's API calls and with its streams, downloads and recordings.
- Xtream and Stalker sources show when the subscription expires, whether it is a trial, and how many connections are in use. Home warns 7 days before a subscription expires (Settings > General > "Warn before a subscription ends", which can also turn it off), and the warning can be dismissed until the next expiry date. When a stream fails because every connection is in use, the player says so ("Connection limit reached (2 of 2 in use)").

### Playlist options

- An M3U playlist whose catch-up does not work as tagged can be overridden in the source's Edit dialog under "Catch-up override" (type, URL template and days).
- M3U episodes are grouped into series with seasons, like those of Xtream and Stalker sources.

### Removing a source

Removing a source hides it and shows an Undo toast. The source is deleted 8 seconds later unless you press Undo, or right away when the app closes or reloads. Removing a source also removes its titles from My List. "Remove all sources…", in the menu beside "Refresh all", first asks you to type a word.

## Live TV

At the top is one channel, over its picture: the one that plays, or else the one you watched last. "Watch live" opens it in the player (while it plays there, the button is "Full window"), "Start over" plays the programme on now from its beginning (on a channel with catch-up), and "…" has the rest of the channel's menu. A catch-up programme you left half-watched is offered there too ("Resume"). The line under the title says what is on next; press it for the channel's programmes, to record one or to be reminded of it. "Games and scores" opens Game Day, and "Multi-view" [several channels at once](#multi-view).

- Below it, each group is a row of its channels. "See all" opens the group, and so do the names above the rows: All channels, Favorites, the groups, your channel lists and Recently watched.
- Press a channel to watch it. Rest the pointer on its picture and it opens in place, with what the programme is about, "Watch live", "Favorite" and "…". A right-click or a long press opens the channel's menu.
- "Cards" shows the channels as pictures of what is on, "List" as lines with number, name and programme. A group of more than 12 channels is shown as lines either way when the guide has no pictures for it.
- With more than one source, the button with the source's name lists the others. A source with radio stations has "TV" and "Radio" beside it.
- Changing live channel shows the channel's logo and number, and what is on now and next, for a few seconds. Settings > Playback > "Show channel info when switching channels" turns it off.
- Type a channel number to zap to it; Enter zaps at once instead of waiting. Page Up and Page Down go to the previous and next channel.
- B, or "Last channel" in the player, returns to the last live channel. Shift+B, or "Channel history" under "More" in the player, lists the last 10 channels with what is on now.
- A channel played from Favorites zaps through your favorites in their order.
- In the player, Previous channel and Next channel are on either side of play. "Channels" (or C, or resting the pointer on the left edge, the right one in Arabic) shows the channels under the picture with what is on: pick one, and they stay for the next.
- When a live channel stops working, the player switches to the same channel on another of your sources and says so, with Undo. "More" in the player lists "Alternate sources" for the channel and can pin a preferred source. Settings > Playback > "Use a backup if a channel fails" turns the switching off.
- "Groups" (Ctrl+B) lists every group with its number of channels and a switch to show or hide it. "New list", "Manage lists", "Manage visible groups…" and "Hidden channels" are at the foot. A groups filter that matches no group offers to search the channels for the same text.
- A group's menu (right-click or long press on its name, or the "…" across from it) has "Hide group", with Undo, and "Manage visible groups…". Manage visible groups has the region picker too; while a filter or a region narrows it, its buttons read "Show these" and "Hide these".
- When most of a source's groups start with a country tag ("US| Sports", "UK: News"), a region picker in the Groups panel shows one country's groups at a time, each tag with its number of groups and, for a country code, the country's name. The rows and the names above them follow it: a line over the channels says which region it is, with "Show all regions" beside it. The group you have open stays listed, and the app remembers the region for each source. The search still covers every region.
- The search field finds channels by name, by number, and by what is on them now. It shows each channel's group, so feeds with the same name tell apart, and typing a channel number shows that channel above the results. "Only in" with the group's name keeps the search inside the group you have open; one that finds nothing there offers "Search all channels".
- Provider heading rows ("#### PRIME ####") show as quiet headings among the channels, not as channels; the arrows pass over them.
- A country tag at the start of a channel's or a group's name ("US| ESPN HD") is shown after the name, small and quiet, so the list leads with what tells channels apart. Only short capital codes move: "NBA: Lakers vs Celtics" and "Sky Sports | Main Event" read as written. Settings > General > "Tidy up channel names" removes the tag from channel names altogether.
- M3U channels with ClearKey DRM (`#KODIPROP` `inputstream.adaptive.license_type=clearkey` and `license_key`, as Kodi and IPTVnator read them) play DASH streams in the built-in player, which takes the keys. The MPV and VLC players cannot, so those channels always use the built-in player.

### Renaming and hiding channels

Right-click a live channel and choose "Rename…" (F2 on the focused channel) or "Hide channel" (Shift+Delete). A renamed channel shows its new name everywhere, and "Reset name" goes back to the provider's. A hidden channel leaves the channel list, search, the guide and zapping; "Hidden channels", at the foot of the Groups panel, shows them and brings them back, and its "Reset all edits" gives every channel of the source its provider's name back and unhides everything. The provider's catalog is never changed, so edits survive refreshes.

### Filtering by quality

The Channel quality button (an HD icon) after the search field on Live TV hides channels below a picture quality. Pick "Any quality" (the default), "HD (720p) and up", "Full HD (1080p) and up" or "4K only". While a minimum is set the button shows it ("720p+", "1080p+" or "4K"), and a line over the channels says so ("Only 1080p+ channels") with "Show all qualities" beside it, which turns the filter off in one press.

The quality comes from the channel name your provider gives: SD, 480p or 576p count as SD; HD or 720p as HD; FHD, Full HD or 1080p as Full HD; UHD, Ultra HD, 4K, 8K or 2160p as 4K ("8K EXCLUSIVE", which some providers write on every event channel, counts as no tag). A tag in front of the name counts too, so "4K-DE - Das Erste" is 4K and "UK HD | Sky" is HD. When a name has several, the highest counts. A name you gave a channel with Rename does not change its quality. Channels whose name has no quality tag still show. To hide them too, turn on "Hide channels with no quality tag" in the same panel; it works only while a minimum is set. Radio stations have no picture and are never filtered, so the Radio page has no quality button.

The filter applies wherever live channels appear: Live TV and its groups with their numbers of channels (a group it empties disappears), the TV guide, search (channels and the guide's programme search), Page Up and Page Down, typing a channel number, Favorites, Recently watched, custom lists, the phone remote, and the alternate sources the player switches to when a channel fails. Favorites and list entries it hides are not removed; they come back when you change the filter. When the filter leaves the channel list or the guide empty, it says so and offers "Show all qualities", and "Show untagged channels" while untagged channels are hidden. An empty custom list, and the Favorites and Recently watched pages when they are empty, cannot tell whether the filter emptied them, so while the filter is on they say it may be hiding channels and offer the same buttons.

## TV guide

- The channels are the rows, time runs along the top, and the white line is now. The top of the page shows one programme, with its picture, what it is about and what can be done with it: until you choose one, what plays, or what is on now on the first channel.
- Press a programme to bring it to the top. Press it again to watch what is on now, to play a finished one from catch-up, or to open the details of a later one. On a phone the first press opens the details.
- The arrow keys move between programmes and channels, the top follows them, and Enter is the second press.
- With a mouse, a programme has its own button at its end while the pointer is on it: "Watch", "Record", or "Remind me" where recording is not available. A short programme has no room for one until you zoom in.
- While the programme at the top plays, its moving picture is the picture of the page, and the white button is "Full window" instead of "Watch live" or "Play from catch-up". Choose another programme and what plays moves to a small picture in the corner; press that to fill the window.
- "Yesterday", "Now", "Tonight", "Tomorrow" and the two days after it are a press away in the row over the channels, and the arrows at its end ("Earlier" and "Later") go one to three hours at a time, as much as the window shows.
- The time window is part of the URL, so Back and Forward step through it and a link opens the same window. T, or the day beside the arrows, jumps to a date and time. On a phone, "Jump to date and time" is in "More actions" at the top.
- The search (the magnifier in the row over the channels, / or Ctrl+F; on a phone, the search icon at the top) finds channels by name and searches programme titles for the next 14 days, grouped by day; picking a hit moves the grid to it and marks the channel. The Search page (Ctrl+F on a page without a search box of its own) and the command palette find programmes too, and open the guide at the one you pick.
- "Record series" on a search hit, or in a programme's details, records every airing of that title on that channel (XMLTV programmes only: the provider's own guide cannot feed a rule). Library > Scheduled lists the rules, which can be paused or removed.
- "All channels", at the start of the row, chooses which channels the guide lists: all of them, your favorites, a custom list, one group, or another source.
- "Filter by genre" picks out movies, sports, news, programmes for kids, or series and shows, and fades the rest.
- "More actions" has "Previous day" and "Next day", "Zoom in" and "Zoom out" (or Ctrl+scroll over the grid), which change the time scale, "Guide settings", and "Go to playing" while the row of the channel that plays is out of sight.
- A channel's right-click menu has "Match guide channel" and the favorite toggle; "…" at the top opens the same menu for the channel shown there.
- When an Xtream channel has nothing in the XMLTV guide, the app shows the provider's own now and next, marked "From the provider's guide" in a programme's details. Settings > TV guide > "Fill gaps from the provider" turns it off.
- A guide that runs early or late can be shifted per source (Edit dialog, Guide tab, in minutes) and per channel ("Match guide channel", Time shift for this channel). Both come on top of the global shift in Settings > TV guide; a channel's own shift replaces the playlist's `tvg-shift`.

## Catch-up

Right-click a channel with catch-up and choose "Browse catch-up" (also over the channels in the player and in the guide's programme dialog). Pick a day, then press any past programme to play it. The day lists the latest programme first. Today begins with the one airing now, which has "Watch live" and "Start over", and ends with what is still to come, to record or to be reminded of. A day with no guide at all lists the archive's hours instead, so you can still watch from a time. The download button next to a finished programme saves it (My videos lists it under the channel). A channel locked by parental controls shows its programmes once the PIN is entered.

## Game Day

Game Day (in the top bar; on phones under More) lists NFL, college football, NBA and MLB games from a week ago to a week ahead, with the channels of your sources that carry each one. College football means the top division (FBS).

- The top is about one game: the one that plays, else one of your teams' that is on, else the closest or biggest one on now that a channel of yours shows. With none on, it is the next game of your teams, else the biggest one to come. It has the score, the clock or the start time, the channel and the quality its name gives, with "Watch live" and what else can be done about the game. While the game plays, its picture is there, and "Full window" gives it the whole window.
- The line of small games under it is the day at a glance, with the one that plays first. Press one to bring it to the top; that starts nothing.
- Pick a league ("All sports" shows all four; each says how many games the day holds, and a red dot marks a league with a game on now; the page opens on the league you picked last) and a day. Days follow US Eastern time, the way ESPN lists games, so a late game can fall on a different day where you live; start times show in your own time zone, with the weekday in front when the game falls on another day there.
- The games come in three groups, your teams' first in each: "On now", "Coming up" and "Finished". "On now" leads the day its games belong to; on another day, that day's own games come first and "On now" follows them. A game shows only once.
- Type in "Search teams" (Ctrl+F) to find a team or a network: "bos cel" finds the Celtics, "espn" every game on ESPN. When the team doesn't play on the day you picked, "Search the week" looks through the days after it.
- "On my channels" hides the games no channel was found for. "1080p+" hides the channels whose name says a lower quality (HD, 720p, SD); press it again to show them. It counts on this page only. When Live TV's [quality filter](#filtering-by-quality) hides them already, "1080p+" shows as on, and a press says where to change it.
- The league, the search and both filters apply to every group; when they leave nothing, "Clear filters" brings everything back.
- Turn off "Show scores" to keep the results from you. Every score goes, and with it what hints at one: the clock, the teams' records, the state of a series. That holds for the Game Day row on Home too.
- On a phone, the button with the sliders opens all of this in one sheet. Once you have scrolled past it, a button at the bottom of the page does the same.
- Each game shows both teams in their colours with their logos, college rankings and the score; under them the clock or the result, the league and the channel it is on. A game to come has the teams' records and its start time instead of a score (TBD while the time isn't set). A press on a game watches it, or watches it again once it is over. A game with nothing to watch yet, or on none of your channels, goes to the top of the page instead.
- A game's menu (…, a right-click or a long press) names its TV networks and has the rest: "Start over", "Where to watch", "Details", "Remind me", "Record", "Add to multi-view", following either team, and the game's Gamecast page on ESPN.
- The star on a team follows it. "My teams" then shows only your teams' games, with a button for each team to stop following it, and "Edit teams" to choose others from a list you can search. While you follow none, "My teams" opens that list. It has the teams that play from today to a week ahead. When none of yours plays on the day you picked, "Find their next games" looks through the days after it.
- "Watch 2 side by side" (or 3, or 4), beside "On now", opens games next to each other in [Multi-view](#multi-view). Pick two to four; you can pick as many as your providers allow at once, and when that is fewer, the page says whose limit it is. It takes the place of what was in Multi-view, with Undo.
- "Where to watch" in a game's menu, or "Other channels" at the top, lists every channel found for the game, with the best one first. US and Canadian channels come first and feeds from abroad last; among the streams sure to show the game, the ones whose name says the highest quality come first, and backup copies follow the main ones. A tag under the channel's name gives the quality its name says (SD, 720p, 1080p or 4K; none when the name doesn't say), and a channel your provider lists twice under the same name shows once. A word beside the tag says why each one is there. "In guide" means a TV guide programme on that channel at that time names both teams; it is the surest kind. "Event channel" means the channel's own name names both teams, as providers name their per-game channels. "Team channel" means the channel is one team's own feed, such as "NBA: Boston Celtics", which carries that team's games. "Network" means the channel is a network ESPN lists for the game, such as ESPN or TNT. "Regional" marks a network channel that may be showing another game: CBS and FOX on NFL Sundays, a network with two games at the same time (such as the Big Ten Network on a college Saturday), regional sports networks and local stations. Alternate broadcasts and overflow channels follow the main feed, and a game on a national network lists only a few of its local stations.
- Watch appears 15 minutes before the start and plays the channel live. "Start over" plays a game that is on from its beginning, and once it is over "Watch again" plays it, both from the channel's catch-up archive; they show only when your provider keeps an archive for that channel and the game is still inside it. Before the start, "Remind me" sets a [reminder](#recording-and-reminders), and Record (where recording is available, and in the menu also while the game is on) schedules a recording of the guide's programme for the game, or, when the guide doesn't have it, from 10 minutes before the start. When the start time is known, the recording runs to at least an hour past the league's usual game length, to allow for overtime and late starts. The recording padding comes on top.
- "Not on your channels" means nothing matched. While a quality filter is on, it also says that the filter may be hiding one: per-game event channels rarely have a quality in their name, so "Hide channels with no quality tag" in Live TV's quality panel hides most of them.
- "Show today's games on Home", at the foot of the page, adds a Game Day row to Home, with your teams' games first. It is off until you turn it on, because the app then asks ESPN for scores while Home is open too.

Things to know:

- Scores and schedules come from ESPN's public scoreboard. ESPN doesn't document it or support it for other apps, so it can change or stop answering. When it fails, the page says it couldn't load scores and keeps showing what it already had.
- Streams are matched from channel names, the TV guide and network names; nothing ties a game to a channel for certain. A game can be missed (a channel named only with a slot number or with team abbreviations the app doesn't know, an event channel in a group whose name doesn't look like sports, a channel you renamed) or matched to the wrong broadcast. Channels that only share a network's name are left out: a local station's news stream ("NBC 4 New York News"), its sister channel ("FOX 9+") and its copies on free streaming services such as Prime Video's and Roku's channels, which never show the games, E! and other channels filed under a network, and a college slot channel such as "NCAAF 06: FOX" for a game of another league. So are guide listings of a replay, or of another game of a playoff series.
- The quality tags and the "1080p+" filter go by what the provider writes in each channel's name, not by the picture itself. A name that says "8K" counts as 4K, except the "8K EXCLUSIVE" some providers put on every event channel, and channels named without a quality (often per-game event channels) stay listed unless "Hide channels with no quality tag" is on in Live TV's quality panel. A channel you renamed goes by its new name here, while Live TV's quality filter goes by the provider's.
- The TV guide usually holds only about two days of past programmes, so older games are matched by channel name and network only.
- Past games play only where your provider keeps a catch-up archive for the channel, and only as far back as that archive goes.
- The page lists the same channels Live TV does: the quality filter, parental controls, English only and hidden channels and groups apply here too.
- The page asks ESPN for the day you pick in every league (so the leagues can count the games), plus today and yesterday for "On now", and for the days ahead when you search the week or choose your teams. With the row on Home switched on, Home asks for today and yesterday too. They refresh every 30 seconds while a game is live, less often otherwise, and not at all while the app's window is hidden or the player covers the page. In the browser the requests go from your browser to ESPN, not through the server.

## Streaming

Streaming (in the top bar, after Shows; on phones under More) sorts the movies and series of all your sources by streaming service, with a tab for each service, drawn in that service's style. There are twelve possible tabs: Netflix, Disney+, Apple TV+, Prime Video, HBO Max, Hulu, Paramount+, Peacock, Showtime, Discovery+, Crunchyroll and Viaplay.

- A tab appears when a movie or series group in one of your playlists carries the service's name, such as "NETFLIX MOVIES", "DISNEY+ SERIES" or "AMAZON SERIES" (Amazon counts as Prime Video, Apple as Apple TV+, HBO as HBO Max). A live group with the service's name adds a Live row to the tab but does not make one on its own, and a service with no titles has no tab. Names that only look alike stay out: "PARAMOUNT PICTURES" is not Paramount+, "TURKISH ATV SERIES" is not Apple TV+, SkyShowtime is not Showtime, and plain "DISCOVERY" is the TV channel, not Discovery+. Tabs come in order of how many titles they hold, most first, unless you set an order in Settings > Streaming. Until there is a tab, Streaming stays out of the top bar, the More sheet and the command palette.
- Opening a tab hands the window to that service: the app's top bar (on a phone, the tab bar) steps aside, and the service's top bar, colours, type and cards take over, always in a dark theme. The strip of tabs stays at the top; switching tabs keeps you on Series, Movies or My List when you were there. The first time you open a tab in a session, a short entrance animation plays, and any key or click skips it. Exit at the end of the top bar, or Esc, leaves the tab for the page you came from (Home when you opened it straight away, for example after a restart). Every page of a tab has its own address, so a reload opens the same tab and page (and so does the next start, while Settings > General > "When the app opens" is "Where I left off"), and Streaming itself opens the tab you used last. Back from a title returns to the same place in the rows.
- Each tab has Home, Series, Movies and My List in its top bar, and a search field that searches only that service (type at least two letters; words can come in any order). Home has a banner of the newest titles over rows:
  - Continue watching (what you started from this service) and My List (what you saved from it).
  - "New on" the service, all its titles newest first, and "Top rated" once at least 10 of its titles have a rating. Some tabs show the first ten of Top rated beside large numbers.
  - "New series" and "New movies" when the tab has both.
  - A row for each kind of title its group names point to, once it has at least 6: Kids and family, Documentaries, Reality, Anime, Stand-up comedy, 4K and Dolby Vision, and others.
  - Up to three rows for recent years ("From 2025").
  - "Live on" the service, the channels of its live groups. A channel plays at once, and Open in Live TV opens the first of those groups.
- Series and Movies are the same page for one kind, with a smaller banner and no Live row. See all on a row opens its titles in a grid that sorts by Recently added, Top rated, Year or Name.
- On Disney+, the Marvel, Pixar, Star Wars and National Geographic rows become tiles under Brands; a tile opens all its titles. A group named only after one of those brands, such as "MARVEL MOVIES", counts as Disney+, unless it also names DC.
- The banner moves on to the next featured title every few seconds. With [TMDB](#movie-and-show-details-from-tmdb) on, the banner shows TMDB's backdrop and plot for the title on show; without it, the provider's backdrop or the poster. Play (Resume when you started it) plays a movie; a series has Episodes, which opens its page.
- A title you open from a tab opens its usual page (resume, episodes, downloads, My List, trailers) in the tab's look, and its links (similar titles, the same title on your other sources) stay in the tab. Play fills the window. Esc shows the page again, with the title going on in the strip, and the next Esc goes back to where you were in the tab. A press on the strip opens the title's page in the tab you started it from, even after you switch tabs; a title you started outside the tabs opens its usual page.
- The language button in the top bar picks what the tab shows: English, All languages, or one of the languages its groups carry. It starts by following Settings > General > English only (English while that is on, All languages while it is off), where English means groups in English, multi-subtitle groups and groups with no language. A different choice is remembered for that tab on this device, a dot on the button marks it, and "Follows the English only setting" in the menu goes back. When a language leaves a tab empty, the tab says so and offers Show all languages.
- "Groups in this tab", beside the language button, lists every playlist group that feeds the tab, under Series, Movies and Live, with its source, title count and language. Turn a group's switch off to leave it out of this tab; Movies, Shows and Live keep it. Groups you hid in Movies, Shows or Live never feed a tab; the sheet lists them as hidden with a link to the page where you unhide them.
- Settings > Streaming:
  - Show the Streaming page: off takes Streaming out of the top bar, the More sheet and the command palette, and keeps your other choices for when you turn it back on.
  - Tabs: a Show switch for each tab, Move up and Move down to set the order, and Default order to go back to most titles first. The number beside each of the first ten tabs is the key that opens it (0 for the tenth); later tabs have no key.
  - Motion: Entrance animation, and Banner motion (off, the banner stays on one title and its picture keeps still). When your system asks for reduced motion, both stay off and cards do not grow under the pointer.
  - Trailers in banners, off by default: the banner plays the featured title's trailer. It needs TMDB, which finds the trailers, and plays them from YouTube's privacy-enhanced player, so YouTube sees your IP address and which trailer plays.
  - Groups: how many groups you left out of a tab, and Bring all back to return every one of them.
- The keyboard reaches everything: the arrow keys move along a row and between rows, Enter opens a title, and the number keys switch tabs. See [Streaming page](#streaming-page) for the full list.
- On a phone, the tab has its own bar at the bottom (Home, Series, Movies, My List and Search) in place of the app's tab bar, with the strip above it while something plays. Exit is at the top.

Things to know:

- A title that is in several of your playlists or groups shows once. The copy it plays comes, in this order, from a group in English or with no language, then a multi-subtitle group, then any other language; a plain copy before a 4K or Dolby Vision one; then the source higher on the Sources page. The 4K copies are in the "4K and Dolby Vision" row, which plays them.
- Titles are matched by name and year, after the provider's prefixes and tags ("NF - ", "[4K]") are taken off. A provider that spells a title its own way can make it show twice, and two different titles with the same name and year show as one.
- Movies and series from Stalker portals are not in the tabs: the app does not keep a copy of a portal's movie and series lists.
- A tab follows your playlists. When a refresh renames or removes the groups behind a tab, the tab goes, and a tab that is open says it has no titles any more and offers the way out.
- Parental controls and hidden groups apply here as they do in Movies and Shows.
- The looks use open-licensed typefaces that come with the app, and each service's name is set in one of them. They are not the services' own logos or fonts, nothing is loaded from the services, and Tsrust IPTV is not connected with any of them.

## Movies and shows

At the top of a source's Movies and Shows pages is one title, over its picture: a good one from what came in last that you have not started. "Play" starts it (a show goes on with the episode that is next), "Details" opens its page, and "…" has the rest of its menu. The rows below are Continue watching, Recently added, Top rated, then one for each of the first categories.

- Movies and episodes remember where you stopped. The title's page then offers "Resume", with how much is left, and "Start over".
- Press a picture in Continue watching to go on from there. Its menu (a right-click or a long press) has "Go to details", "Mark as watched" and "Remove from continue watching".
- The names above the rows open all movies or shows, or one category. The list button after them, and "All categories" at the foot of the page, show every category, with a filter to find one by name.
- "All years" ("Choose years…" at the end of its list takes any two), "Any rating" and the order beside them ("Recently added" until you change it) choose which titles you see and which come first. "All languages" is there when the provider files its categories under languages, and "All services" when several are named after a streaming service. In a category your choices stay while you go to another, and the address keeps them.
- "Hide watched", in the "…" beside the categories (or Shift+W), leaves out what you have seen. "Manage categories", in the same menu, hides the categories you do not want.
- Ctrl+F or / searches the source's movies or shows; in a category with a dozen titles or more it searches that category.
- A poster's menu (a right-click, a long press, Shift+F10 or the context-menu key) has "Play", "Open details", "Add to My List" and "Mark as watched". S adds the title under the cursor to My List or takes it out, and in a category W marks it watched or unwatched. A watched title has a tick.
- "…" on a title's page has "Add to favorites", "Mark as watched" ("Mark show watched" on a show's) and, for a movie, "Download". When another of your sources has the same movie, "Other sources" is there too: play that copy, or choose the source that Play uses. A downloaded movie plays from this device, and "Stream instead" plays it from the provider.
- Press an episode of a show to play it. Its "…" has "Details", with the whole of what it is about, "Mark as watched" and "Download". The "…" beside the seasons marks a whole season watched and shows the episodes as pictures or as a list, and a long season has a field to find an episode by its number or name.
- Near the end of an episode, a card counts down to the next one. Use "Play now" to skip the countdown, or press N to play the next item in the queue. Shift+P goes back one episode, and so does "Previous episode" in the "…" of the show's page while it plays.
- Movies and shows can have plots, cast, trailers and more from TMDB when you turn it on; see [Movie and show details from TMDB](#movie-and-show-details-from-tmdb). A person under Cast then opens a page with those of their titles that this source has.

## The player

- The player fills the window. "Back" (or Esc) shows the page again, and what plays goes on in the strip along the foot of the window; "Full window" in the strip, or Shift+F, opens the player again. A radio station plays in the strip.
- "Guide" and "Search" beside "Back" go to those pages while it plays on.
- The controls go away after a few seconds. Move the mouse, tap the picture or press Tab to bring them back.
- "Channels", "Up next", "Episodes" (of a show), "More like this" (for a movie) and "More" open a panel under the picture, which stays in view. The names at the top of the panel lead from one to the other. Esc, "Close" or a press on the picture puts it away. The keys that show something over the picture (Shift+B, Shift+C, I) open the player with it while it plays in the strip.
- "Up next" has the channel's programmes: the ones before, to watch again on a channel with catch-up, and the ones to come, to record or to be reminded of.
- "Subtitles" turns them on and off. The arrow beside it (or Shift+C) opens "Subtitles and audio", with the languages of both.
- On a touch screen, a double tap on the left or right side of the picture goes 10 s back or ahead (live TV only when the stream can seek).
- Turn a phone sideways while a video plays at the top of a page, and it fills the window; turn the phone back for the page.
- A stream that drops or stalls is reconnected quietly (up to three tries in about 20 s), and a movie picks up where it stopped. Settings > Playback > "Reconnect when playback drops".
- Picture ("More", or the right-click menu): aspect ratio (Original, 16:9, 4:3, Stretch), zoom or crop (Crop to fill, 110 %, 125 %, 150 %) and, with the MPV player, deinterlacing. The choice applies to every channel and is kept until you set it back.
- Sync ("Subtitles and audio", or the right-click menu) shifts subtitles and audio in 100 ms steps. Audio delay needs the MPV player; subtitle delay works in every player. Both go back to zero when the stream changes.
- Stream info (I, "More", or the right-click menu) shows the engine, codecs, resolution, frame rate, bitrates, channels, hardware decoding, dropped frames, buffer, container and server host. It never shows the full URL or credentials.
- Subtitle files: "Load subtitle file…" in "Subtitles and audio" takes SRT, WebVTT or ASS/SSA files, and "Off" turns them off. Settings > Subtitles sets the subtitle size, colour, background and position with a live preview; "Subtitle style" in the player changes the same look in place.
- Sleep timer ("More", or Z to cycle off, 15, 30, 45, 60 and 90 minutes): stop after a number of minutes, at the end of the programme (live TV, from the guide), or at the end of the episode or movie. A minute before the end a notice offers "Keep watching (+15 min)" or "Cancel timer"; then the sound fades out over the last 30 seconds and live TV stops or a video pauses.
- Screenshots: "Take screenshot" (under "More" and in the right-click menu), or S while a video plays, saves the current frame as a PNG in `Pictures\Tsrust IPTV` on Windows or `~/Pictures/Tsrust IPTV` on macOS (in `screenshots` in the app data folder when there is no Pictures folder), with an Open button in the toast. In the browser the picture goes to your downloads. A stream whose server forbids copying its picture (no CORS) says so. There is no picture to save from an external player or a radio station.

### mpv and VLC

The built-in player is the default. To play inside the window with mpv in the desktop app, make mpv available (on Windows, put `mpv.exe` in `vendor/mpv/` beside the app, or install it with WinGet, Scoop or Chocolatey; on macOS, install it with Homebrew: `brew install mpv`), then choose Embedded mpv under Settings > Playback > Player. That setting has a row for each kind of content (Live TV, Catch-up TV, and Movies and shows), so each can use its own player; a row you have not set uses the player chosen before. On Windows, if the app can't find mpv, set its path in Settings > External players; on macOS, embedded mpv loads Homebrew's `libmpv` and ignores that setting. The same rows offer mpv and VLC as external players, in their own window. See [mpv not found](#mpv-not-found).

## Picture-in-picture

The "Picture in picture" button in the strip and in the player, or "Picture in picture" in the video's right-click menu, works differently in the two in-app players.

With the built-in player, in the desktop app and in the browser, the video moves into the browser engine's own floating PiP window, which stays on top of other windows. Press the button again, or use the floating window's own controls, to bring the video back. When the browser does not support picture-in-picture, the strip has no such button, and the one in the player is "Small player", which goes back to the page with the video in the strip.

With embedded mpv, the app window itself shrinks to a small always-on-top player. On Windows, resizing keeps the video's aspect ratio; on macOS it does not. Esc, F, or "Exit picture in picture" at its top gives the app window its previous size and position back. If you quit while in PiP, the next launch opens at the normal window size, not the PiP size: the saved window state never records PiP bounds.

## Multi-view

Multi-view plays up to four live channels at once. "Multi-view" at the top of Live opens it. "Add to multi-view", in a channel's right-click menu and under "More" in the player, puts a channel there.

- The next free place offers recent and favorite channels; press one to add it. "Add a channel" opens the full list.
- One channel has the sound and says "Sound on". Press "Listen" on another, or its picture, to hear that one instead. Press "Sound on" to mute it.
- "One large" and "Same size" are two ways to lay the channels out. "More actions" has all three by name (Side by side, Grid of four, One large, three small), and "Clear wall".
- Point at a channel to make it large, to watch it in the player or to close it. Its "…" menu has the same, with "Replace" and "Move to another slot". You can also drag one channel onto another to swap them.
- Under the channels are the number of connections in use, the volume of the whole wall, and full screen.
- When a source would play on more tiles than its account allows connections, the page warns.

The [multi-view keys](#multi-view-page) are listed with the other shortcuts.

## Recording and reminders

In the desktop app, embedded mpv can record the playing stream (`mpv.record`). Files go to the folder set in Settings > Recording (Recordings folder), or `<downloads folder>/recordings` when that is not set, named `<title>-YYYYMMDD-HHMM.ts`. mpv copies the stream as is and starts at the next keyframe; its recorder is marked experimental upstream.

Scheduled recordings and reminders:

- A programme's details in the TV guide, and "Up next" in the player, offer "Remind me" and "Record". "Record" in the player's controls records what is on now to its end; press it again to stop. "Record…" in a channel's menu on Live can also record the channel for 30 minutes to 3 hours. A bell or a red dot marks those programmes in the grid and list views.
- Reminders fire a few minutes before the start (Settings > Recording) while the app runs, including when it is hidden in the tray. They show a system notification and a toast with "Watch now", or switch to the channel with Undo.
- Recordings run without the player, as a direct copy for plain MPEG-TS streams (and Xtream live channels) or through a headless mpv for HLS and DASH, with 1 minute of padding before and 5 after by default. Files are named `<Channel> - <Programme> - <YYYY-MM-DD HHmm>.ts`. A dropped stream is retried into part files. A recording that was due while the app was closed is marked missed.
- Library > Scheduled lists what is recording now, what is coming up, and recent results. My videos > Recordings plays, shows and deletes the files. A delete waits eight seconds for Undo; closing the app or the page in that time carries it out. On Windows the file goes to the Recycle Bin; on macOS and on Linux, as in the Docker image, it is deleted for good. Show in folder is in the desktop app only.
- Series recording rules come from the guide search; see [TV guide](#tv-guide).
- In the browser (server mode), recording needs mpv on the server. The Docker image includes it; elsewhere, install mpv on the server's `PATH`. Without it Record is hidden. The server records only plain MPEG-TS streams and Xtream live channels; it refuses HLS, DASH and other streams when you schedule them, so record those in the desktop app. Reminders show in the app with "Watch now". The app never asks for permission to show browser notifications. If you allowed notifications for the site in the browser's site settings, a browser notification appears as well; browsers allow that only over HTTPS or on localhost.

## Downloads

- Movies and episodes download from every kind of source, and "Download season" on a show's page queues every episode of the season not downloaded yet. An M3U movie that streams as an HLS playlist cannot be saved as a file and says so.
- Finished catch-up programmes download from the archive page (see [Catch-up](#catch-up)).
- Downloads go to `downloads/` in the app data folder unless you choose another downloads folder. In the browser they always go to `<data dir>/downloads` on the server.
- My videos plays what you downloaded, also offline. A movie or show there opens a page like the one it has in Movies or Shows, with Play or Resume and what you can do with the file. Downloads and My videos have their own keys; see [Keyboard shortcuts](#keyboard-shortcuts).

### Download speed

A movie or episode downloads over several connections at once when the server allows it, up to 8 per file. The app starts with 2, adds more while each one makes the file faster, and replaces a slow connection with a fresh one. Playback and recordings always come first: a download gives back connections when you start watching.

While a download runs, its row shows how many connections and sources it uses, for example "4 connections · 3 sources", and "From <source>" when the bytes come from another source's copy. While anything downloads, the top of the page shows a small graph of the total download speed. "Speed details" in a running row's menu opens a breakdown:

- which sources are serving the file ("Main source", "Identical copy") and how fast each is;
- the source's connection limit ("Account allows N", "Test found N allowed", or "Limit unknown");
- one sentence on what holds the speed back, such as "More connections no longer add speed", "<source> allows 2 connections at once", or a provider that caps each connection;
- "Recent changes": what happened in the last minute, such as a copy joining or leaving, a connection test's result, or a fall back to one connection ("The downloads folder's drive can't hold a split file, so it downloads on one connection", or "Extra connections could not be opened, so it downloads on one connection").

Settings > Downloads has four related settings:

- Max connections per file: Auto (the default) or a fixed number from 1 to 8.
- Use other sources to speed up downloads (on): when another of your sources has the same file, byte for byte, the download reads from both. The app checks the copies match before it uses one and again while it downloads, and drops a copy that stops matching. Turning it off takes effect at once, also for downloads already running.
- Allow equivalent copies (off): lets a download whose own source is busy start from another source's copy with the same quality and format instead of waiting. "The file may differ from the one you picked": it can be a different encode, so it is off by default. While Use other sources is off, the switch is disabled and shows off, with the note "Needs “Use other sources to speed up downloads” on"; your choice comes back when you turn Use other sources on again.
- Connection tests: one switch per Xtream and Stalker source.

What a learned connection limit means: many providers report how many connections an account may open, and some allow more than they report. When a large download has room, the app tests the source. A finished test is repeated at most once a week; an interrupted one is tried again after 10 minutes. A test opens extra connections one at a time, keeps each open for a few seconds without downloading anything over it, and stops when the provider refuses one, when it drops your oldest connection to make room, or at 9 connections. The number of connections the provider kept open is what the test learned. If that is more than the account reports, later downloads from the source use it. If the provider later refuses a connection below that number, the app lowers it to the connections that were working, or drops it when that is no more than the account reports, and tests again after 10 minutes. Settings shows the account's figure ("Account reports N") and what the test found: the number ("Test found N allowed") when it is above the account's, when the account reports none, or when the test reached 9 without a refusal; otherwise how the test ended ("Test found extra connections refused", "Test found the oldest connection dropped"), then the date ("tested Nov 17"). Before the first test it says "Not tested yet", and "Testing now" while one runs. A test runs only for a download that may use several connections: no speed limit, Download speed-up not Off for the source (Settings then says "Download speed-up is off for this source, so it is never tested"), and no fall back to one connection earlier in the download. It stops at once, learning nothing, if you start playback or a recording, or pause or cancel the download; the source is then left alone for 10 minutes. If the download finishes or fails during a test, the app keeps any connections the test had already proved beyond what it knew, and tests again after 10 minutes. Turn the switch off for a provider that objects ("Off: downloads keep to the account's limit"), or press Forget result to drop what the test learned, so the source follows the account's figure again and the next large download tests anew, even within those 10 minutes.

## My List, favorites, channel lists and watch stats

Library, in the top bar (on a phone, under More), has a tab for each of the places that keep something for you. Which one?

- My List: movies and shows to watch later, in the order you choose.
- Favorites: channels, movies and shows you come back to (the heart).
- Channel lists: your own groups of live channels, such as Sports or Kids.
- Recently watched: everything you played, newest first, kept for you.
- Watch stats: how long you watched, day by day.

[Downloads](#downloads), My videos and [Scheduled](#recording-and-reminders) are tabs of Library too.

My List, Favorites and channel lists open as pictures. The Grid and List buttons at the end of the page's tools turn them into one line each, with a handle to drag it by; each page remembers what you chose. Every entry has a menu: right-click it, hold it on a touch screen, or press Shift+F10 on it.

### My List

My List keeps movies and shows to watch later. Point at a poster and press its bookmark, or press My List on the title's page. The list also has a row on Home, and at its top is what you started and did not finish. Move a title with "Move up" and "Move down" in its menu, with Alt+Up/Down, or by dragging its line; that works while the list is sorted by "My order". W marks the movie you are on watched, and Delete removes the title you are on, with Undo.

### Favorites

Favorites (`/favorites`) hold the channels, movies and shows you mark with the heart: beside "Watch" or in the menu of a channel, in the menu (⋯) of a title's page, or with S on a channel on Live. Channels, movies and shows each have a part of their own and an order of their own: move an entry with its menu, with Alt+Up/Down, or by dragging its line. Delete or the menu removes one (Undo brings it back). A channel's menu here is the one Live has, so you can add a favorite to a channel list or to multi-view from here. A source's own favorites are at `/s/<source>/favorites`.

### Recently watched

Recently watched (`/recent`) lists every channel, movie and episode you played, newest first, grouped by day. A movie or show you stopped part way shows how far you got and how much is left, and pressing it goes on from there; its menu opens the title's page or clears the progress. Remove one entry with Delete or its menu, or empty the whole history with Clear history (it asks first, and Undo brings it back).

### Channel lists

Channel lists hold live channels from any of your sources. Press L on a channel or choose "Add to list…" in its menu. The lists are in Library (`/lists`) and among the groups on Live. "Watch this list" goes on with the channel you watched last, or starts at the first. A channel played from a list zaps through the list in its order (Page Up / Page Down). "Manage lists" renames, reorders (also with Alt+Up/Down) and deletes them with Undo, and puts a list on Home as a row. A channel the provider drops stays in the list, marked unavailable. Channels the [quality filter](#filtering-by-quality) hides leave the list until you change the filter; a list that shows nothing while the filter is on says the filter may be hiding channels and offers "Show all qualities".

### Watch stats

Watch stats (`/stats`) show the time watched per day over the last 7 or 30 days (7 and 3 switch), split into live TV and movies and shows, with the most watched channels and titles. The log stays on this device, keeps 90 days, and Clear stats empties it.

## Parental controls

Settings > Parental controls: set a 4 to 8 digit PIN, then lock whole groups there or from a group's right-click menu, a channel from its right-click menu, and a movie or show from its page. Adult groups can be locked automatically. Locked content is either hidden everywhere until the PIN is entered, or stays visible and asks for the PIN before it opens. An unlock lasts 15 minutes by default; "Lock now" (Settings > Parental controls, "Lock parental controls now" in the command palette, Ctrl+K, or Ctrl+Alt+L) ends it. A forgotten PIN can't be reset, so keep it somewhere safe.

## Remote control

Settings > Remote control turns on a small web remote served at `http://127.0.0.1:7310/` (the port is configurable). Open it in another browser tab or window on the same machine to change channels, type a number, set volume, seek back 10 s or forward 30 s, and play, pause or stop. It lists the channels of the source you last opened in Live TV, also right after the app starts. The remote page is in English only. By default it binds to 127.0.0.1 only and rejects requests whose `Host` or `Origin` is not loopback, so other devices on the network cannot use it.

To use a phone, turn on "Allow phones on this network" under Settings > Remote control (desktop app only, off by default). The app then also listens on this computer's private network addresses (home Wi-Fi or Ethernet, never public ones). Press "Show pairing code" and scan the QR code with the phone's camera; the code works once, expires after 5 minutes, and is hidden again after use. Each paired phone appears in the list below the code, where you can revoke it, and "Reset pairing" signs out every phone. Unpaired devices on the network see a "Not paired" page and cannot control playback. Windows may ask to allow access on private networks the first time; choose Allow. In server mode this option is hidden.

## Phones and touch screens

Below 640 px the places are in a tab bar at the bottom: Home, Live (the source you last opened), Guide, Search and More. More lists Radio when your only source has it, Movies, Shows, Streaming, Game Day and Multi-view first, then the Library pages, your sources and Settings. The Search tab also finds settings by name ("subtitles", "font size", "pin") below its results. The theme is in Settings > Look.

In a window that is narrow but not a phone, the top bar closes up step by step: first its spacing, then only the place you are in keeps its name and the others show their icons. Point at an icon for its name.

- The strip of what plays sits above the tab bar, with the picture, the name, play and Close. A tap opens the page of what plays, and a swipe down closes the player.
- In the player, a tap shows or hides the controls instead of pausing; use the play button to pause. A double tap in the middle goes fullscreen, and one near the left or right edge goes 10 seconds back or ahead. Mouse clicks still pause.
- A long press opens the menu that a right-click opens with a mouse.
- Settings starts with the list of its sections. Press one to open it; Back returns to the list.

## Appearance, language and startup

- Settings opens on Everyday, the few settings most people change (on a phone, on the list of its sections). The other sections have the rest, and "Search settings" finds one by name.
- Settings > Look: a dark or light theme, or the one your device uses, and "True black" for the dark theme. "Color" is "From the picture", so the app takes the colour of what is on screen, or one of six colours that stay. "Spacing" can be compact, "Text and button size" goes from 90 to 125 %, and you choose the size of posters and what Home shows.
- The UI ships in 19 languages (Settings > General > Language; English is the fallback). English is bundled with the app; every other locale is loaded when you pick it or on start-up, and the first frame waits for it, so there is no English flash.
- Settings > General > "English only" hides channels, movies and shows whose name or group marks another language. Anything without a clear language still shows.
- By default the app returns to the screen you last used (Settings > General > "When the app opens"). A fresh install opens Home.
- The window reopens at its last size and position. If that spot is no longer on any monitor (for example, a screen was unplugged), it is moved back onto one. To always open maximized or fullscreen instead, use Settings > General > Window at startup (desktop app). F11 leaves a fullscreen start.
- The Windows app closes its page to save memory while it is minimized (after 20 seconds), while a separate full-screen player covers it, and while a video plays undisturbed in the full window. It is back where it was when you return, and downloads, recordings, reminders and the phone remote go on. The page stays while it has something you could lose: a dialog, a half-typed field, multi-view, a sleep timer.
- What the player has buffered of a movie or a live channel goes to a temporary file, deleted when playback stops. It needs 20 GB of free space; with less, the buffer is kept in memory.
- Posters, channel logos and backdrops are cached on disk the first time they show, so pages you have seen fill in at once, also offline. Settings > Backup and storage > Image cache shows how much it holds, clears it, and sets its limit (250 MB to 5 GB, default 500 MB); past the limit the pictures used longest ago are dropped. In the browser the server keeps the cache.
- Settings > Backup and storage > "Reset settings" puts every setting back to its default, including language, theme, player paths and the image cache limit. Sources, favorites, history, downloads, the added guide addresses and the TMDB API key stay, and the tour and What's new do not show again. In the browser the player and folder paths also stay, because only the desktop app can change them.

## Keyboard shortcuts

Press `?` in the app for the full list. The main ones:

| Keys | Action |
| --- | --- |
| Ctrl+K | Command palette |
| Ctrl+F or / | Search this page (Live TV's channels, a category, the guide, My List...), or everything on a page without its own search |
| Ctrl+R | Recently watched (desktop app; in a browser it reloads the page) |
| Ctrl+Shift+L | Switch light / dark theme |
| Ctrl+Alt+L | Lock parental controls now (while an unlock is running) |
| Alt+Shift+S | Open Streaming (while the top bar shows it; see [Streaming page](#streaming-page) for its own keys) |
| F8 | Move focus to notifications |
| F11 | Fullscreen: the player while something plays, otherwise the whole app |
| ? | Shortcut help |
| Ctrl+B | Open or close the groups (live TV) |
| T | Jump to a date and time (TV guide) |
| 0-9 | Type a channel's number to switch to it, in live TV or over any page that live TV covers; Enter switches at once instead of waiting. In the TV guide, go to that channel's row |
| Page Up / Page Down | Previous / next channel (live TV; from a custom list, the list's order) |
| Shift+Page Up / Shift+Page Down | Page through the focused channel list (plain Page Up / Page Down change the channel while live TV plays) |
| Space or K | Play / pause |
| F | Fullscreen (in picture-in-picture: back to the full window) |
| Shift+F | Fill the window with the player, or go back to the page |
| Left / Right | Seek 10 s |
| Shift+Left / Shift+Right | Seek 30 s |
| N | Play the next episode in the queue |
| Shift+P | Play the previous episode in the queue |
| J / L | Seek 10 s (live TV only when the stream can seek) |
| B | Back to the last live channel |
| Shift+B | Channel history (live TV) |
| G / H | Subtitles 100 ms earlier / later |
| Shift+G / Shift+H | Audio 100 ms earlier / later (MPV player) |
| I | Show or hide stream info |
| Up / Down | Volume 5 % |
| M | Mute |
| C | Captions on / off (while live TV fills the window: the channel list) |
| Shift+C | Subtitles menu: load a subtitle file, pick a track, change the look |
| Z | Sleep timer: off, 15, 30, 45, 60, 90 minutes |
| S | Take a screenshot (while a video plays; in a focused live channel list S still toggles the favorite) |
| Play/Pause, Stop, Next track, Previous track | The keyboard's media keys: play or pause, stop, and next or previous channel on live TV (otherwise the next or previous item). They also work while typing |
| Shift+N | Add a source (Sources page) |
| L | Add the focused channel to a custom list (live TV, list pages) |
| F2 | Rename the focused channel (live TV, list pages) |
| Shift+Delete | Hide the focused channel (live TV, list pages) |
| Alt+Up / Alt+Down | Move the focused source, favorite, title, list or list channel up / down (Sources, Favorites, My List, and the Manage lists and Edit channels dialogs) |
| W | Mark the focused movie watched or unwatched (My List), or the title under the cursor (a category of movies or shows, an actor's page) |
| Shift+W | Hide or show watched titles (Movies, Shows and their categories) |
| 7 / 3 | Show the last 7 / 30 days (Watch stats) |
| S | Add or remove the title under the cursor in My List (the rows and categories of Movies and Shows, an actor's page) |
| Shift+F10 or the context-menu key | Open the menu of the poster under the cursor (the rows and categories of Movies and Shows, an actor's page) |
| Delete | Remove the focused title (My List), favorite (Favorites), item (Recently watched), episode (a title's page in My videos) or recording (My videos) |
| P / R / X / Delete / O | Pause or resume / retry / cancel / remove / show in its folder the focused download (Downloads; O in the desktop app) |
| Backspace | Back to My videos from a video's page |
| Esc | Close the open dialog or overlay; leave fullscreen, then the full window; leave picture-in-picture; in a category, and on the page of a movie, show or actor, go back to where you came from (a grid returns to the title you opened) |

Space, the arrows and Page Up / Page Down control the player while it fills the window, in fullscreen, in picture-in-picture, on a video's page in My videos, or while focus is on the strip. While what plays is in the strip and focus is on the page, they scroll the page and move through its lists and radio buttons as usual; only on Live and on a channel list do Page Up and Page Down still change the channel. Over an open dialog the app's shortcuts are off except Esc, F11, Ctrl+Shift+L, Ctrl+Alt+L, and Ctrl+K inside the command palette (it closes it). Ctrl+F, and Ctrl+R in the desktop app, also do nothing in a text field, so they never throw away what you typed.

### Multi-view page

| Keys | Action |
| --- | --- |
| 1-4 | Give that tile the sound |
| F | Full screen for the wall |
| M | Mute or unmute the wall |
| L | Next layout that holds the tiles |
| A | Add a channel |
| Arrow keys | Move focus between the tiles and the free place, and on to the page's buttons |
| Home / End | Focus the first or last slot |
| Enter or Space | Give the focused tile the sound |
| R | Replace the focused tile's channel |
| S | Move the focused tile: press S, then S or Enter on another tile to swap the two (S again on the same tile, or Esc, cancels) |
| Z | Make the focused tile the large one, or put it back |
| Delete or Backspace | Close the focused tile (Undo in the toast) |

### Streaming page

| Keys | Action |
| --- | --- |
| 1-9, 0 | Open the tab with that number (0 is the tenth; not while typing) |
| Left / Right | On the tab strip: open the previous or next tab (in Arabic the other way round). In a row: move along it |
| Home / End | The first or last tab (tab strip), or the first or last title (a row) |
| Up / Down | Move between rows, landing on the title nearest the same place; Up from the first row reaches the banner |
| Enter | Open the focused title |
| Space | Open the preview of the focused title, in tabs whose cards open one (Esc closes it) |
| Ctrl+F or / | The tab's search field |
| S | Add or remove the focused title in My List (See all, Search and My List grids) |
| Esc | On Home, Series, Movies and My List: leave the tab for the page you came from. On Search and See all: go back inside the tab. On a title page: go back to where you were in the tab. In the search field, the first Esc leaves the field |

## Movie and show details from TMDB

Movies and shows can have plots, cast, trailers, ratings, artwork, similar titles, and actor pages from TMDB. This is off by default. Turn it on in Settings > Posters and details and enter your own API key there, or put `TMDB_API_KEY=...` in a `.env` file in the app data folder or the working directory (see `.env.example`). A key saved in Settings wins over the `.env` file. Results are cached in SQLite.

This product uses the TMDB API but is not endorsed or certified by TMDB.

## Backups and migrating from IPTVnator

Settings > Backup and storage exports and imports the IPTVnator playlist backup format (`iptvnator-playlist-backup`, version 1). A backup exported from IPTVnator imports here with its playlists, favorites, recently viewed items, hidden groups, playback positions, and EPG URLs, and a backup exported here opens in IPTVnator.

A backup made here also keeps My List, your custom channel lists, channel renames and hidden channels, series recording rules, the watch history behind the Stats page, the subtitle style and the Hide watched setting of the movie and series grids, parental locks and the parental options, never the PIN. While parental controls are locked, a "Replace" import is refused until you unlock them with the PIN.

By default, exports omit the separate Xtream and Stalker password fields, Xtream request headers and Stalker signature keys (turn on "Include Xtream and Stalker passwords and keys" to keep them). Playlist and guide URLs, playlist contents, and Stalker MAC addresses remain and may contain credentials. Treat every backup as private. Xtream and Stalker entries are re-synced on import. If a portal cannot be reached, the source is still added, and its favorites and history are applied once the portal has synced (at the latest on the next app start after a successful refresh).

## Using it in a browser (server mode)

The same interface runs in a browser against `iptv-server`, the app's core behind a small web server. The [README](../README.md#run-the-server-with-docker) has the Docker one-liner, and [deploy/README.md](../deploy/README.md) has a setup with HTTPS and a password for use from phones and TVs.

- The API answers only when the browser uses localhost, an IP address, or a name listed in `--allowed-hosts` / `IPTV_ALLOWED_HOSTS` (comma list; `*` turns the check off). When the server listens beyond loopback (the Docker image sets `IPTV_HOST=0.0.0.0`), its own host name and that name's `.local` form also work. Behind a reverse proxy at `tv.example.com`, set `IPTV_ALLOWED_HOSTS=tv.example.com`. The proxy also has to send `X-Forwarded-Proto` and pass the `Host` header on as the browser sent it, or changes and live updates get 403 (nginx: `proxy_set_header Host $http_host;` and `proxy_set_header X-Forwarded-Proto $scheme;`; see [deploy/README.md](../deploy/README.md#other-setups)).
- The stream proxy, downloads and playlist, guide, Xtream and Stalker requests only reach LAN addresses that belong to the source's own host and port. Pass `--allow-private-targets` (`IPTV_ALLOW_PRIVATE_TARGETS=true`, or `1`/`yes`/`on`) on a trusted network to lift that.
- In the browser, playlists and EPG files cannot be opened from the server's disk (upload the playlist text or use an http(s) guide URL instead), and downloads always go to `<data dir>/downloads` (Settings shows the folder, read-only). Playback uses the built-in player only: MPV, VLC and the External players settings are desktop features.
- The Docker image includes mpv for scheduled recordings (it is not used for playback).
- The web build can be installed as an app (PWA manifest and service worker). Browsers allow that only on a secure origin: `localhost`, or HTTPS. Copy buttons and ClearKey channels have the same limit; see [deploy/README.md](../deploy/README.md#why-https).
- `iptv-server --health` checks a running server; the Docker image uses it as its HEALTHCHECK.

Server flags: `iptv-server --port 7180 --data-dir ./.data --static ./dist`. It binds 127.0.0.1 unless you pass `--host`.

## Your data

The desktop app keeps everything under the platform app data folder (`%APPDATA%\com.philly.tsrustiptv` on Windows, `~/Library/Application Support/com.philly.tsrustiptv` on macOS): `iptv.db` (SQLite), `logs/` (rotating JSON logs, secrets redacted), `image-cache/` (cached posters and logos, size-capped), and `downloads/` unless you choose another downloads folder. A corrupt database is moved aside as `iptv.db.corrupt-<timestamp>` and a fresh one is created.

The server keeps its database, logs, image cache and downloads (recordings included) in its data directory (`--data-dir`, `/data` in the Docker image).

## Troubleshooting

### mpv not found

Embedded playback needs mpv. Without it the app says so once ("mpv wasn't found") and plays streams in the built-in player for the rest of the session. On Windows, put `mpv.exe` in `vendor/mpv/` or install mpv with WinGet, scoop or choco and restart the app, or set its path in Settings > External players, which makes the next stream try mpv again. On macOS, run `brew install mpv` and restart the app; embedded mpv there loads Homebrew's `libmpv`, so the path setting does not change it. When mpv is found but fails to start, the notice offers "Try mpv again".

### The window opens off-screen

The saved position is checked against the monitors connected at startup, and a window that would land off every monitor is moved back onto one. If it still happens, report it with the monitor layout.

### An import seems stuck

Use "Cancel import" on the source card, or Cancel in the Add source dialog. For "Refresh all", use Stop. Nothing half-imported is kept. A playlist or guide download that stops sending data is dropped after 20 s.

### The TV guide is empty after an update

This version clears the saved guide once on its first start (database migration 0007) and the next EPG refresh, which starts within a minute of start-up, downloads every guide again. Settings > TV guide > "Refresh all guides" starts it at once.

### A source fails to load

A source that fails to load keeps its name and details, and its card on the Sources page says what went wrong with a Try again button. Edit fixes the details without removing the source or its favorites.

- Timeouts ("didn't answer in time"): the app gives a server 10 s to accept the connection and 15 s to start answering, then stops waiting instead of hanging. Check that the server address and port are right and that the server is online in a browser, then use Try again. Large playlists are not cut off by these limits; only a stalled download is.
- Unreachable server while adding a source or testing a connection: the app waits 3 s for the connection, without retries, and then says "Could not reach <host>" (error code `network`). After 2 s the dialog shows "Still trying to reach <host>" with Cancel.
- Bad credentials (Xtream username or password, Stalker MAC): the portal answers 401 or 403, or reports the account as expired or disabled. Fix the details with Edit; a Stalker portal only accepts the MAC registered with your provider.
- Not found (404): the playlist or portal address is wrong. For Xtream the server address is `http://host:port` (pasting a full `get.php` link fills in the fields for you); for Stalker use the portal address ending in `/c/`.
- A single stream address (an `.m3u8`, `.ts` or `.mp4` link) pasted as a playlist URL fails right away with a hint instead of downloading the stream. Use the address of the playlist that lists your channels.
- "Answered with a web page instead of a playlist": the address points at a login or error page, not an M3U file. Use the playlist URL your provider gives you (it usually ends in `.m3u`, `.m3u8` or `get.php?...&type=m3u`).

### Error codes

A failed source shows "Error code: X" on its card.

| Code | Meaning |
| --- | --- |
| `network` | The server could not be reached |
| `timeout` | The server did not answer in time |
| `auth` | The credentials or MAC were rejected |
| `not_found` | The address is wrong |
| `invalid` | The response or the entered details are not usable |
| `unsupported` | The format or portal feature is not supported |
| `conflict` | Another run of the same source is already going (or the run was cancelled) |
| `server` | The provider answered with a server error (5xx) or a rate limit (429); try again later |
| `engine_missing` | mpv was not found or would not run (see [mpv not found](#mpv-not-found)) |
| `io`, `db`, `internal` | A local file, database or app fault. These are worth reporting with the logs |

### Logs

Logs live in `%APPDATA%\com.philly.tsrustiptv\logs` on Windows and `~/Library/Application Support/com.philly.tsrustiptv/logs` on macOS (Settings > About > "Open log folder"). Secrets are redacted. When you report a problem, see [SECURITY.md](../SECURITY.md) for anything security-related and the issue tracker for the rest.
