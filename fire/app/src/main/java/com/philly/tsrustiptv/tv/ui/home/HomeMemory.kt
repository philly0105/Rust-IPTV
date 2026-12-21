package com.philly.tsrustiptv.tv.ui.home

import com.philly.tsrustiptv.core.HeroInfo
import com.philly.tsrustiptv.core.HomeLoad
import com.philly.tsrustiptv.core.HomeStamp

/**
 * What Home remembers while the app process lives, and forgets when it dies: its last load with
 * the stamp it was made under, and the hero's details. Switching tabs drops Home's screen, and
 * without this every return drew a spinner and resolved the Store's lists again before showing a
 * rail. Now the screen builds its first frame from the load kept here, and loads again only when
 * the stamp has moved.
 *
 * One load is kept, of what Home's rails show (`Home.railLimits`, and 30 titles of each Recently
 * added rail), so it stays small whatever the size of the lists and the catalog. It holds no card:
 * the screen builds those when it shows the load, under the parental rules of that moment.
 */
object HomeMemory {
    class Kept(val stamp: HomeStamp, val load: HomeLoad)

    @Volatile
    var last: Kept? = null

    /**
     * The details the hero last showed, with its card's key: used only for the same card, and
     * never drawn for a title that is locked (the screen asks that each time it composes).
     */
    @Volatile
    var heroInfo: Pair<String, HeroInfo>? = null
}
