# Tsrust IPTV documentation

[user-guide.md](user-guide.md) is for people using the app. The other pages hold only what the code and its tests cannot show: design decisions, accepted tradeoffs, and rules no check enforces. Read the page for the area you change.

- [SPEC.md](SPEC.md): cross-cutting rules (wire contract, database access, backups, parental gate)
- [account.md](architecture/account.md): Xtream and Stalker subscription status
- [appearance.md](architecture/appearance.md): accent, OLED black, density, UI scale, glass
- [backup.md](architecture/backup.md): IPTVnator playlist backup import and export
- [catalog.md](architecture/catalog.md): items, categories, paged queries, search
- [channel-edits.md](architecture/channel-edits.md): hiding and renaming channels
- [design-system.md](architecture/design-system.md): the kit in `src/ui` and the tokens in `src/styles`
- [desktop.md](architecture/desktop.md): the Tauri shell, its media proxy and window handling
- [downloads.md](architecture/downloads.md): download queue and My Videos
- [epg.md](architecture/epg.md): XMLTV import, storage, channel matching, the guide grid
- [failover.md](architecture/failover.md): smart reconnect and live failover
- [guide-search.md](architecture/guide-search.md): guide programme search
- [image-cache.md](architecture/image-cache.md): poster, logo and backdrop cache
- [lists.md](architecture/lists.md): custom channel lists
- [m3u.md](architecture/m3u.md): M3U parsing and import
- [multiview.md](architecture/multiview.md): the multi-view wall
- [onboarding.md](architecture/onboarding.md): first-run tour and What's new
- [parental.md](architecture/parental.md): PIN, locks and hide mode
- [performance.md](architecture/performance.md): query cache timing and the entry chunk budget
- [players.md](architecture/players.md): mpv, VLC, embedded mpv and the built-in engines
- [recording.md](architecture/recording.md): reminders and scheduled recordings
- [remote-control.md](architecture/remote-control.md): the phone remote
- [screenshot.md](architecture/screenshot.md): player screenshots
- [server.md](architecture/server.md): `iptv-server`, its API, proxy and deployment
- [settings.md](architecture/settings.md): the settings document
- [sources.md](architecture/sources.md): adding, refreshing and removing sources
- [sports.md](architecture/sports.md): the Sports page
- [stalker.md](architecture/stalker.md): Stalker / Ministra portals
- [stats.md](architecture/stats.md): watch stats
- [subtitles.md](architecture/subtitles.md): subtitle files and their look
- [tmdb.md](architecture/tmdb.md): TMDB enrichment
- [ui-shell.md](architecture/ui-shell.md): shell layout, shortcuts, dashboard, i18n
- [userstate.md](architecture/userstate.md): favorites, recents, playback positions
- [vod-browsing.md](architecture/vod-browsing.md): year filters and watched state
- [watchlist.md](architecture/watchlist.md): My List
- [xtream.md](architecture/xtream.md): Xtream Codes
