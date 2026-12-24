package com.philly.tsrustiptv.tv.ui.home

import com.philly.tsrustiptv.core.HeroInfo
import com.philly.tsrustiptv.core.Home
import com.philly.tsrustiptv.core.HomeLoad
import com.philly.tsrustiptv.core.HomeStamp
import com.philly.tsrustiptv.tv.App
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * What Home remembers while the app process lives, and forgets when it dies: its last load with
 * the stamp it was made under, and the details of the picks at the top. Switching tabs drops Home's screen, and
 * without this every return drew a spinner and resolved the Store's lists again before showing a
 * rail. Now the screen builds its first frame from the load kept here, and loads again only when
 * the stamp has moved.
 *
 * One load is kept, of what Home's rails show (`Home.railLimits`, and 30 titles of each Recently
 * added rail), so it stays small whatever the size of the lists and the catalog. It holds no card:
 * the screen builds those when it shows the load, under the parental rules of that moment.
 *
 * The first cards of it also go to disk ([save], `Cache.home`), for the first Home of the next
 * process.
 */
object HomeMemory {
    /** `fileStamp`: `Cache.homeStamp` before the load, for [save]. */
    class Kept(val stamp: HomeStamp, val load: HomeLoad, val fileStamp: Int)

    /** How long after the last load or details Home is written to disk: past the start and a burst of loads. */
    private const val SAVE_AFTER_MS = 3000L

    @Volatile
    var last: Kept? = null

    /**
     * The details the picks at the top have shown, by their card's key: used only for the same
     * card, and never drawn for a title that is locked (the screen asks that each time it
     * composes). Only the present picks' are kept. Main thread.
     */
    val infos = HashMap<String, HeroInfo>()

    /** The first pick's key: the one the next start opens on. Main thread. */
    var top: String? = null

    /** `reportFullyDrawn` was called: once per process. Main thread. */
    var reported = false

    private var saving: Job? = null

    /**
     * Writes what is kept here for the next start, once nothing new has come for a moment. Only a
     * Home on top loads, so nothing is written over and over while something plays, and a file
     * that would not change is left alone. Main thread.
     */
    fun save(app: App, home: Home) {
        saving?.cancel()
        saving = app.scope.launch {
            delay(SAVE_AFTER_MS)
            val kept = last ?: return@launch
            val hero = top?.let { key -> infos[key]?.let { key to it } }
            withContext(Dispatchers.IO) { app.cache.writeHome(home.saved(kept.load, kept.stamp.ids, hero), kept.fileStamp) }
        }
    }
}
