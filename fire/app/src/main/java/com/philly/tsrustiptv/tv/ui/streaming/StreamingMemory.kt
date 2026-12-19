package com.philly.tsrustiptv.tv.ui.streaming

import com.philly.tsrustiptv.core.ServiceId
import java.util.EnumSet

/**
 * What the streaming area remembers while the app process lives, and forgets when it dies: the
 * service opened last and which services have played their entrance. A relock or a return from
 * standby keeps the process, so neither replays the entrance.
 */
object StreamingMemory {
    /** The service opened last, so the wall focuses its tile again. */
    @Volatile
    var lastService: ServiceId? = null

    private val entered: MutableSet<ServiceId> = EnumSet.noneOf(ServiceId::class.java)

    /** True until [markEntered] for this service: its entrance is due. */
    fun entranceDue(service: ServiceId): Boolean = synchronized(entered) { service !in entered }

    fun markEntered(service: ServiceId) {
        synchronized(entered) { entered.add(service) }
    }
}
