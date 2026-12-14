' Demo.brs (prefix demo_): the "demo" source type, a provider made of fixture data so every
' screen works without an IPTV account. Same function shapes as Xtream.brs/Stalker.brs/M3u.brs.
' Needs Util.brs, Model.brs, Cache.brs.
'
' Streams are public test streams, fetched only when the demo source exists and something plays:
' Apple's HLS examples (devstreaming-cdn.apple.com), Mux (test-streams.mux.dev), Unified
' Streaming (demo.unified-streaming.com) and Google's sample videos and their images
' (storage.googleapis.com/gtv-videos-bucket). One channel points at a missing stream on purpose,
' to show the playback error. README.md, Privacy, lists these hosts.

function demo_gtv(name as string) as string
    return "https://storage.googleapis.com/gtv-videos-bucket/sample/" + name
end function

' The live groups and channels: [{ group: Group, items: [Channel] }].
function demo_live() as object
    apple = "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8"
    apple16x9 = "https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8"
    bunny = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"
    steel = "https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8"
    news = [
        mdl_channel({ id: "d-l-1", name: "Demo News FHD", num: 1, groupId: "d-g-news", epgId: "demo.news", archive: true, archiveDays: 2, url: apple }),
        mdl_channel({ id: "d-l-2", name: "Demo World HD", num: 2, groupId: "d-g-news", epgId: "demo.world", url: apple16x9 }),
        mdl_channel({ id: "d-l-3", name: "Offline test channel", num: 3, groupId: "d-g-news", epgId: "", url: "https://test-streams.mux.dev/tsrust-demo-missing/index.m3u8" })
    ]
    sports = [
        mdl_channel({ id: "d-l-4", name: "UK | Demo Sports 1 HD", num: 4, groupId: "d-g-sports", epgId: "demo.sports1", url: bunny }),
        mdl_channel({ id: "d-l-5", name: "Demo Sports 2 4K", num: 5, groupId: "d-g-sports", epgId: "demo.sports2", url: steel })
    ]
    kids = [
        mdl_channel({ id: "d-l-6", name: "Demo Kids", num: 6, groupId: "d-g-kids", epgId: "demo.kids", url: bunny }),
        mdl_channel({ id: "d-l-7", name: "Demo Toons SD", num: 7, groupId: "d-g-kids", epgId: "demo.toons", url: apple16x9 })
    ]
    return [
        { group: mdl_group("d-g-news", "News", news.Count(), "live"), items: news },
        { group: mdl_group("d-g-sports", "Sports", sports.Count(), "live"), items: sports },
        { group: mdl_group("d-g-kids", "Kids", kids.Count(), "live"), items: kids }
    ]
end function

function demo_movies() as object
    added = 1704067200
    films = [
        mdl_movie({ id: "d-m-1", name: "Big Buck Bunny", poster: demo_gtv("images/BigBuckBunny.jpg"), groupId: "d-g-open", year: 2008, rating: "6.5", added: added, ext: "mp4", url: demo_gtv("BigBuckBunny.mp4") }),
        mdl_movie({ id: "d-m-2", name: "Elephants Dream", poster: demo_gtv("images/ElephantsDream.jpg"), groupId: "d-g-open", year: 2006, rating: "6.1", added: added + 3600, ext: "mp4", url: demo_gtv("ElephantsDream.mp4") }),
        mdl_movie({ id: "d-m-3", name: "Sintel", poster: demo_gtv("images/Sintel.jpg"), groupId: "d-g-open", year: 2010, rating: "7.4", added: added + 7200, ext: "mp4", url: demo_gtv("Sintel.mp4") }),
        mdl_movie({ id: "d-m-4", name: "Tears of Steel", poster: demo_gtv("images/TearsOfSteel.jpg"), groupId: "d-g-open", year: 2012, rating: "6.3", added: added + 10800, ext: "mp4", url: demo_gtv("TearsOfSteel.mp4") })
    ]
    shorts = [
        mdl_movie({ id: "d-m-5", name: "For Bigger Blazes", poster: demo_gtv("images/ForBiggerBlazes.jpg"), groupId: "d-g-shorts", year: 2013, added: added + 14400, ext: "mp4", url: demo_gtv("ForBiggerBlazes.mp4") }),
        mdl_movie({ id: "d-m-6", name: "For Bigger Escapes", poster: demo_gtv("images/ForBiggerEscapes.jpg"), groupId: "d-g-shorts", year: 2013, added: added + 18000, ext: "mp4", url: demo_gtv("ForBiggerEscapes.mp4") }),
        mdl_movie({ id: "d-m-7", name: "For Bigger Fun", poster: demo_gtv("images/ForBiggerFun.jpg"), groupId: "d-g-shorts", year: 2013, added: added + 21600, ext: "mp4", url: demo_gtv("ForBiggerFun.mp4") })
    ]
    return [
        { group: mdl_group("d-g-open", "Open movies", films.Count(), "movie"), items: films },
        { group: mdl_group("d-g-shorts", "Shorts", shorts.Count(), "movie"), items: shorts }
    ]
end function

function demo_seriesList() as object
    shows = [
        mdl_series({ id: "d-s-1", name: "Chromecast Shorts", poster: demo_gtv("images/ForBiggerJoyrides.jpg"), groupId: "d-g-series", year: 2013, rating: "5.9", added: 1704153600 }),
        mdl_series({ id: "d-s-2", name: "Open Movie Classics", poster: demo_gtv("images/ElephantsDream.jpg"), groupId: "d-g-series", year: 2006, rating: "6.8", added: 1704240000 })
    ]
    return [{ group: mdl_group("d-g-series", "Demo series", shows.Count(), "series"), items: shows }]
end function

' Writes the fixture catalog through Cache.brs. -> { ok, data: { counts } }
function demo_sync(source as object, progress as object) as object
    w = cache_beginSync(source.id)
    counts = { live: 0, movie: 0, series: 0 }
    parts = { live: demo_live(), movie: demo_movies(), series: demo_seriesList() }
    total = 3
    done = 0
    for each kind in ["live", "movie", "series"]
        if progress <> invalid then progress.report(kind, done, total)
        groups = []
        for each part in parts[kind]
            groups.Push(part.group)
        end for
        cache_putGroups(w, kind, groups)
        for i = 0 to parts[kind].Count() - 1
            items = parts[kind][i].items
            cache_putItems(w, kind, i, items)
            counts[kind] = counts[kind] + items.Count()
        end for
        done = done + 1
    end for
    if not cache_commit(w, counts) then return { ok: false, error: { code: "storage", message: "cache write failed" } }
    if progress <> invalid then progress.report("done", total, total)
    return { ok: true, data: { counts: counts } }
end function

' -> { ok, data: MovieInfo }
function demo_movieInfo(source as object, id as string) as object
    plots = {
        "d-m-1": "A giant rabbit takes on three bullying rodents. Blender Foundation open movie.",
        "d-m-2": "Two men explore an endless, strange machine. The first Blender open movie.",
        "d-m-3": "A lonely girl searches for the baby dragon she raised. Blender Foundation open movie.",
        "d-m-4": "Warriors and scientists try to save the world from robots in near-future Amsterdam."
    }
    for each part in demo_movies()
        for each item in part.items
            if item.id = id then
                plot = plots.Lookup(id)
                if not u_isString(plot) then plot = "A short sample film for testing playback."
                return { ok: true, data: { plot: plot, cast: "Blender Foundation", director: "", genre: "Animation", backdrop: item.poster, duration: 600, rating: item.rating, year: item.year } }
            end if
        end for
    end for
    return { ok: false, error: { code: "notFound", message: "no such demo movie" } }
end function

' -> { ok, data: SeriesInfo }
function demo_seriesInfo(source as object, id as string) as object
    if id = "d-s-1" then
        s1 = [demo_episode("d-e-1", 1, "For Bigger Blazes", "ForBiggerBlazes"), demo_episode("d-e-2", 2, "For Bigger Escapes", "ForBiggerEscapes"), demo_episode("d-e-3", 3, "For Bigger Fun", "ForBiggerFun")]
        s2 = [demo_episode("d-e-4", 1, "For Bigger Joyrides", "ForBiggerJoyrides"), demo_episode("d-e-5", 2, "For Bigger Meltdowns", "ForBiggerMeltdowns")]
        seasons = [{ num: 1, name: "Season 1", episodes: s1 }, { num: 2, name: "Season 2", episodes: s2 }]
        return { ok: true, data: { plot: "Short sample clips, two seasons, for testing episodes and Up next.", cast: "", genre: "Shorts", backdrop: demo_gtv("images/ForBiggerJoyrides.jpg"), year: "2013", rating: "5.9", seasons: seasons } }
    end if
    if id = "d-s-2" then
        s1 = [demo_episode("d-e-6", 1, "Elephants Dream", "ElephantsDream"), demo_episode("d-e-7", 2, "Big Buck Bunny", "BigBuckBunny")]
        return { ok: true, data: { plot: "The Blender Foundation's first open movies.", cast: "Blender Foundation", genre: "Animation", backdrop: demo_gtv("images/ElephantsDream.jpg"), year: "2006", rating: "6.8", seasons: [{ num: 1, name: "Season 1", episodes: s1 }] } }
    end if
    return { ok: false, error: { code: "notFound", message: "no such demo series" } }
end function

function demo_episode(id as string, num as integer, title as string, file as string) as object
    return mdl_episode({ id: id, num: num, title: title, plot: "", still: demo_gtv("images/" + file + ".jpg"), duration: 15, ext: "mp4", url: demo_gtv(file + ".mp4") })
end function

' args { kind, item, start?, duration? } -> { ok, data: { url, format, headers } }. Catch-up plays
' the channel's own stream.
function demo_streamUrl(source as object, args as object) as object
    item = u_aa(args.item)
    url = u_str(item.url)
    if url = "" then return { ok: false, error: { code: "notFound", message: "no stream" } }
    return { ok: true, data: { url: url, format: u_streamFormat(url), headers: {} } }
end function

function demo_account(source as object) as object
    return { ok: true, data: { status: "Active", expires: 0, maxConnections: 1, activeConnections: 0 } }
end function

' Half-hour programmes around now, the same titles every day. -> { ok, data: [Programme] }
function demo_shortEpg(source as object, channel as object) as object
    return { ok: true, data: demo_programmes(u_str(channel.id), u_nowSec(), 4) }
end function

' `count` half-hour programmes starting with the one on at `nowSec`.
function demo_programmes(channelId as string, nowSec as integer, count as integer) as object
    titles = ["Morning Report", "Open Studio", "The Long Read", "Match Highlights", "Cartoon Hour", "Night Desk", "Science Now", "Travel Diary"]
    seed = 0
    for i = 1 to Len(channelId)
        seed = seed + Asc(Mid(channelId, i, 1))
    end for
    slot = 1800
    start = nowSec - (nowSec mod slot)
    out = []
    for i = 0 to count - 1
        s = start + i * slot
        title = titles[((s \ slot) + seed) mod titles.Count()]
        out.Push({ start: s, stop: s + slot, title: title, desc: "A demo programme." })
    end for
    return out
end function
