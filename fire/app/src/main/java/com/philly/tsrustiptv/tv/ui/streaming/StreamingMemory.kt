package com.philly.tsrustiptv.tv.ui.streaming

import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.Wall
import java.util.EnumSet

/**
 * What the streaming area remembers while the app process lives, and forgets when it dies: the
 * service opened last, which services have played their entrance and the wall as it was last
 * read. A relock or a return from standby keeps the process, so neither replays the entrance.
 */
object StreamingMemory {
    /** The service opened last, so the wall focuses its tile again. */
    @Volatile
    var lastService: ServiceId? = null

    /** The wall's last read (twelve tiles at most) and the stamp it was read under. */
    @Volatile
    private var wall: Pair<Any, Wall>? = null

    /**
     * The wall as it was last read, when nothing it depends on has changed since (same `stamp`:
     * the index's generation, the parental session, the store's last write). A tab switch drops
     * the wall's screen, and without this every return to the tab drew a blank frame and read
     * the tiles again before showing them.
     */
    fun wall(stamp: Any): Wall? = wall?.takeIf { it.first == stamp }?.second

    fun keepWall(stamp: Any, read: Wall) {
        wall = stamp to read
    }

    private val entered: MutableSet<ServiceId> = EnumSet.noneOf(ServiceId::class.java)

    /** True until [markEntered] for this service: its entrance is due. */
    fun entranceDue(service: ServiceId): Boolean = synchronized(entered) { service !in entered }

    fun markEntered(service: ServiceId) {
        synchronized(entered) { entered.add(service) }
    }
}
