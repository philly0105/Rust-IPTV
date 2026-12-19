// The "demo" source type: a provider made of fixture data so every screen works without an IPTV
// account (a port of roku/app/components/lib/Demo.brs).
//
// Streams are public test streams, fetched only when the demo source exists and something plays:
// Apple's HLS examples (devstreaming-cdn.apple.com), Mux (test-streams.mux.dev), Unified Streaming
// (demo.unified-streaming.com). The Roku channel's Google sample videos and posters
// (storage.googleapis.com/gtv-videos-bucket) stopped answering, so movies and episodes play the
// same three hosts' on-demand HLS streams and have no artwork. One channel points at a missing
// stream on purpose, to show the playback error.
package com.philly.tsrustiptv.core

object DemoProvider : Provider {
    override val streamUrlIsLocal: Boolean get() = true

    /** The three public on-demand test streams; the debug Streaming demo source plays these too. */
    val onDemandStreams: List<String> = listOf(
        "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",
        "https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8",
        "https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8",
    )

    /** A stream for a sample title, the same one each time; no artwork. */
    private fun gtv(name: String): String =
        if (name.endsWith(".jpg")) "" else onDemandStreams[name.sumOf { it.code } % onDemandStreams.size]

    /** The live groups and their channels. */
    fun live(): List<Pair<Group, List<Channel>>> {
        val apple = "https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8"
        val apple16x9 = "https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_16x9/bipbop_16x9_variant.m3u8"
        val bunny = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8"
        val steel = "https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8"
        val news = listOf(
            Channel(id = "d-l-1", name = "Demo News FHD", num = 1, groupId = "d-g-news", epgId = "demo.news", archive = true, archiveDays = 2, url = apple),
            Channel(id = "d-l-2", name = "Demo World HD", num = 2, groupId = "d-g-news", epgId = "demo.world", url = apple16x9),
            Channel(id = "d-l-3", name = "Offline test channel", num = 3, groupId = "d-g-news", url = "https://test-streams.mux.dev/tsrust-demo-missing/index.m3u8"),
        )
        val sports = listOf(
            Channel(id = "d-l-4", name = "UK | Demo Sports 1 HD", num = 4, groupId = "d-g-sports", epgId = "demo.sports1", url = bunny),
            Channel(id = "d-l-5", name = "Demo Sports 2 4K", num = 5, groupId = "d-g-sports", epgId = "demo.sports2", url = steel),
        )
        val kids = listOf(
            Channel(id = "d-l-6", name = "Demo Kids", num = 6, groupId = "d-g-kids", epgId = "demo.kids", url = bunny),
            Channel(id = "d-l-7", name = "Demo Toons SD", num = 7, groupId = "d-g-kids", epgId = "demo.toons", url = apple16x9),
        )
        return listOf(
            Group("d-g-news", "News", news.size, Kind.LIVE) to news.map { it.withQuality() },
            Group("d-g-sports", "Sports", sports.size, Kind.LIVE) to sports.map { it.withQuality() },
            Group("d-g-kids", "Kids", kids.size, Kind.LIVE) to kids.map { it.withQuality() },
        )
    }

    fun movies(): List<Pair<Group, List<Movie>>> {
        val added = 1704067200L
        fun movie(n: Int, name: String, file: String, group: String, year: String, rating: String = "") = Movie(
            id = "d-m-$n", name = name, poster = gtv("images/$file.jpg"), groupId = group, year = year, rating = rating,
            added = added + (n - 1) * 3600, ext = "m3u8", url = gtv("$file.mp4"),
        )
        val films = listOf(
            movie(1, "Big Buck Bunny", "BigBuckBunny", "d-g-open", "2008", "6.5"),
            movie(2, "Elephants Dream", "ElephantsDream", "d-g-open", "2006", "6.1"),
            movie(3, "Sintel", "Sintel", "d-g-open", "2010", "7.4"),
            movie(4, "Tears of Steel", "TearsOfSteel", "d-g-open", "2012", "6.3"),
        )
        val shorts = listOf(
            movie(5, "For Bigger Blazes", "ForBiggerBlazes", "d-g-shorts", "2013"),
            movie(6, "For Bigger Escapes", "ForBiggerEscapes", "d-g-shorts", "2013"),
            movie(7, "For Bigger Fun", "ForBiggerFun", "d-g-shorts", "2013"),
        )
        return listOf(
            Group("d-g-open", "Open movies", films.size, Kind.MOVIE) to films,
            Group("d-g-shorts", "Shorts", shorts.size, Kind.MOVIE) to shorts,
        )
    }

    fun seriesList(): List<Pair<Group, List<Series>>> {
        val shows = listOf(
            Series(id = "d-s-1", name = "Chromecast Shorts", poster = gtv("images/ForBiggerJoyrides.jpg"), groupId = "d-g-series", year = "2013", rating = "5.9", added = 1704153600),
            Series(id = "d-s-2", name = "Open Movie Classics", poster = gtv("images/ElephantsDream.jpg"), groupId = "d-g-series", year = "2006", rating = "6.8", added = 1704240000),
        )
        return listOf(Group("d-g-series", "Demo series", shows.size, Kind.SERIES) to shows)
    }

    override fun sync(source: Source, env: ProviderEnv, progress: SyncReporter): Outcome<Counts> {
        val w = env.cache.beginSync(source.id)
        var counts = Counts()
        val parts: List<Pair<String, List<Pair<Group, List<CatalogItem>>>>> =
            listOf(Kind.LIVE to live(), Kind.MOVIE to movies(), Kind.SERIES to seriesList())
        for ((done, part) in parts.withIndex()) {
            val (kind, groups) = part
            progress.report(kind, done, parts.size)
            w.putGroups(kind, groups.map { it.first })
            for ((i, group) in groups.withIndex()) {
                w.putItems(kind, i, group.second)
                counts = counts.with(kind, counts[kind] + group.second.size)
            }
        }
        if (!w.commit(counts)) return err(ErrorCode.STORAGE, "cache write failed")
        progress.report("done", parts.size, parts.size)
        return Outcome.Ok(counts)
    }

    private val plots = mapOf(
        "d-m-1" to "A giant rabbit takes on three bullying rodents. Blender Foundation open movie.",
        "d-m-2" to "Two men explore an endless, strange machine. The first Blender open movie.",
        "d-m-3" to "A lonely girl searches for the baby dragon she raised. Blender Foundation open movie.",
        "d-m-4" to "Warriors and scientists try to save the world from robots in near-future Amsterdam.",
    )

    override fun movieInfo(source: Source, id: String, env: ProviderEnv): Outcome<MovieInfo> {
        val item = movies().flatMap { it.second }.firstOrNull { it.id == id }
            ?: return err(ErrorCode.NOT_FOUND, "no such demo movie")
        return Outcome.Ok(
            MovieInfo(
                plot = plots[id] ?: "A short sample film for testing playback.",
                cast = "Blender Foundation", genre = "Animation", backdrop = item.poster, duration = 600,
                rating = item.rating, year = item.year,
            ),
        )
    }

    private fun episode(id: String, num: Int, title: String, file: String) = Episode(
        id = id, num = num, title = title, still = gtv("images/$file.jpg"), duration = 15, ext = "m3u8", url = gtv("$file.mp4"),
    )

    override fun seriesInfo(source: Source, id: String, env: ProviderEnv): Outcome<SeriesInfo> = when (id) {
        "d-s-1" -> Outcome.Ok(
            SeriesInfo(
                plot = "Short sample clips, two seasons, for testing episodes and Up next.", genre = "Shorts",
                backdrop = gtv("images/ForBiggerJoyrides.jpg"), year = "2013", rating = "5.9",
                seasons = listOf(
                    Season(1, "Season 1", listOf(episode("d-e-1", 1, "For Bigger Blazes", "ForBiggerBlazes"), episode("d-e-2", 2, "For Bigger Escapes", "ForBiggerEscapes"), episode("d-e-3", 3, "For Bigger Fun", "ForBiggerFun"))),
                    Season(2, "Season 2", listOf(episode("d-e-4", 1, "For Bigger Joyrides", "ForBiggerJoyrides"), episode("d-e-5", 2, "For Bigger Meltdowns", "ForBiggerMeltdowns"))),
                ),
            ),
        )
        "d-s-2" -> Outcome.Ok(
            SeriesInfo(
                plot = "The Blender Foundation's first open movies.", cast = "Blender Foundation", genre = "Animation",
                backdrop = gtv("images/ElephantsDream.jpg"), year = "2006", rating = "6.8",
                seasons = listOf(Season(1, "Season 1", listOf(episode("d-e-6", 1, "Elephants Dream", "ElephantsDream"), episode("d-e-7", 2, "Big Buck Bunny", "BigBuckBunny")))),
            ),
        )
        else -> err(ErrorCode.NOT_FOUND, "no such demo series")
    }

    /** Catch-up plays the channel's own stream. */
    override fun streamUrl(source: Source, request: StreamRequest, env: ProviderEnv): Outcome<StreamAddress> {
        val url = when (val item = request.item) {
            is Channel -> item.url
            is Movie -> item.url
            is Episode -> item.url
        }
        if (url.isNullOrEmpty()) return err(ErrorCode.NOT_FOUND, "no stream")
        return Outcome.Ok(StreamAddress(url, streamFormat(url)))
    }

    override fun account(source: Source, env: ProviderEnv): Outcome<Account?> =
        Outcome.Ok(Account(status = "Active", expires = 0, maxConnections = 1, activeConnections = 0))

    /** Half-hour programmes around now, the same titles every day. */
    override fun shortEpg(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> =
        Outcome.Ok(programmes(channel.id, nowSec(), 4))

    /** `count` half-hour programmes starting with the one on at `nowSec`. */
    fun programmes(channelId: String, nowSec: Long, count: Int): List<Programme> {
        val titles = listOf("Morning Report", "Open Studio", "The Long Read", "Match Highlights", "Cartoon Hour", "Night Desk", "Science Now", "Travel Diary")
        val seed = channelId.sumOf { it.code }
        val slot = 1800L
        val start = nowSec - (nowSec % slot)
        return (0 until count).map { i ->
            val s = start + i * slot
            Programme(s, s + slot, titles[((s / slot + seed) % titles.size).toInt()], "A demo programme.")
        }
    }
}
