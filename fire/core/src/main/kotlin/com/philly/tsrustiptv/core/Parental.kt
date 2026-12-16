// Parental-control decisions every screen asks: a port of roku/app/components/lib/Parental.brs.
//
//   locks     Store "locks" list. Keys are item refs or group keys from groupKey(). Lock a group
//             with store.setLocked(Parental.groupKey(sourceId, kind, groupName), groupName, true).
//   hidden    Store "hidden" list, same keys. Hidden by the user, not a parental lock: hidden
//             items stay out of lists whatever the PIN.
//   settings  parentalEnabled, parentalMode ("hide" | "ask"), parentalPin (a salted hash, never
//             the PIN), autoLockAdult, parentalTries ({ f: wrong PINs in a row, u: lockout end }).
//   session   the unlock lasts until the app is left (or lock()); it lives in `unlocked`.
//
// Controls are on when a PIN is set. With controls off nothing is locked, hidden by a lock or
// asked for, but the locks are kept for when a PIN is set again.
package com.philly.tsrustiptv.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.security.MessageDigest
import java.util.zip.CRC32

/** What to tell the user after a failed PIN check (`ui/Text.kt` words it). */
sealed interface PinError {
    /** Too many wrong PINs: nothing is checked for `seconds` more. */
    data class LockedOut(val seconds: Long) : PinError

    /** Wrong, with `count` tries left before a wait. */
    data class TriesLeft(val count: Int) : PinError

    data object Wrong : PinError
}

/** What a lock or hidden key points at. */
sealed interface LockTarget {
    data class GroupKey(val sourceId: String, val kind: String, val name: String) : LockTarget
    data class ItemKey(val sourceId: String, val kind: String, val id: String) : LockTarget
}

/** The lock state read once, for deciding many rows: see [Parental.snapshot]. */
class LockSnapshot internal constructor(
    private val on: Boolean,
    private val locks: Set<String>,
    private val adult: Boolean,
) {
    private val groups = HashMap<String, Boolean>()

    /** Answers as [Parental.isLocked] did when the snapshot was taken. */
    fun isLocked(ref: String, groupName: String): Boolean {
        if (!on) return false
        if (ref in locks) return true
        if (groupName.isEmpty()) return false
        val p = parseRef(ref) ?: return false
        val key = Parental.groupKey(p.sourceId, p.kind, groupName)
        return groups.getOrPut(key) { key in locks || (adult && Parental.isAdultGroup(groupName)) }
    }
}

/** Parental controls over one [Store]. One per app (`App.get().parental`). */
class Parental(private val store: Store) {

    companion object {
        /** Wrong PINs in a row before a pause. */
        const val LOCKOUT_AFTER = 5

        /** The longest pause, in seconds. */
        const val LOCKOUT_MAX_SECS = 300

        private val adultTokens = setOf("xxx", "adult", "adults", "18+", "+18", "porn", "erotic", "playboy", "hustler", "private")
        private val adultProbes = listOf("xxx", "adult", "18", "porn", "erotic", "playboy", "hustler", "private")

        /**
         * True when a group name marks adult content: one of the adult tokens as a whole token, any
         * case. "[XXX]" and "|18+|" match while "Pornography" and "Adulting" don't; "Adult Swim" is
         * a brand and doesn't count.
         */
        fun isAdultGroup(name: String): Boolean {
            val lower = name.lowercase()
            if (adultProbes.none { lower.contains(it) }) return false
            val t = tokens(lower)
            for (i in t.indices) {
                if (t[i] in adultTokens) {
                    val isSwim = t[i] == "adult" && i + 1 < t.size && t[i + 1] == "swim"
                    if (!isSwim) return true
                }
            }
            return false
        }

        /** Runs of letters, digits and "+"; characters past ASCII count as letters. */
        fun tokens(text: String): List<String> {
            val out = ArrayList<String>()
            val cur = StringBuilder()
            for (c in text) {
                if (c in '0'..'9' || c in 'a'..'z' || c in 'A'..'Z' || c == '+' || c.code > 127) {
                    cur.append(c)
                } else if (cur.isNotEmpty()) {
                    out.add(cur.toString())
                    cur.setLength(0)
                }
            }
            if (cur.isNotEmpty()) out.add(cur.toString())
            return out
        }

        /**
         * The lock/hide key of a group: "g:{sourceId}:{kind}:{groupName}". Episodes belong to
         * series groups. A name over 64 characters is cut to 48 plus "~" and a checksum.
         */
        fun groupKey(sourceId: String, kind: String, groupName: String): String {
            var name = groupName
            if (name.length > 64) {
                val crc = CRC32().apply { update(groupName.toByteArray(Charsets.UTF_8)) }.value
                name = groupName.take(48) + "~" + "%08x".format(crc)
            }
            return "g:$sourceId:${groupKind(kind)}:$name"
        }

        private fun groupKind(kind: String): String = if (kind == Kind.EPISODE) Kind.SERIES else kind

        /** What a lock or hidden key points at, or null for anything else. */
        fun describeKey(key: String): LockTarget? {
            if (key.startsWith("g:")) {
                val rest = key.substring(2)
                val a = rest.indexOf(':')
                if (a <= 0) return null
                val b = rest.indexOf(':', a + 1)
                if (b < 0 || b == a + 1) return null
                return LockTarget.GroupKey(rest.substring(0, a), rest.substring(a + 1, b), rest.substring(b + 1))
            }
            val p = parseRef(key) ?: return null
            return LockTarget.ItemKey(p.sourceId, p.kind, p.id)
        }

        /** The pause after `failed` wrong PINs in a row: 30 s doubling, at most 300 s. */
        fun lockoutSecs(failed: Int): Int {
            if (failed < LOCKOUT_AFTER) return 0
            var secs = 30
            repeat(failed - LOCKOUT_AFTER) {
                secs *= 2
                if (secs >= LOCKOUT_MAX_SECS) return LOCKOUT_MAX_SECS
            }
            return secs
        }

        /** 4 to 8 ASCII digits. */
        fun isValidPin(pin: String): Boolean = pin.length in 4..8 && pin.all { it in '0'..'9' }

        /** One digit repeated (0000) or a straight run up or down (1234, 8765): a hint only. */
        fun isWeakPin(pin: String): Boolean {
            if (!isValidPin(pin)) return false
            val step = pin[1] - pin[0]
            if (step < -1 || step > 1) return false
            for (i in 2 until pin.length) if (pin[i] - pin[i - 1] != step) return false
            return true
        }

        /** "sha256$salt$hex" of a PIN. */
        fun hash(pin: String, salt: String): String = "sha256$" + salt + "$" + sha256("$salt:$pin")

        /** True when `pin` gives the stored hash. */
        fun matches(pin: String, stored: String): Boolean {
            val parts = stored.split("$")
            if (parts.size != 3 || parts[0] != "sha256") return false
            return sha256(parts[1] + ":" + pin) == parts[2]
        }

        private fun sha256(text: String): String =
            MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    private val session = MutableStateFlow(false)

    /** True while the PIN has been entered this session (collect it to redraw locked lists). */
    val unlocked: StateFlow<Boolean> = session

    // ---- state -----------------------------------------------------------------------------------

    /** Controls on and a PIN set. */
    fun isEnabled(): Boolean = store.bool("parentalEnabled") && store.str("parentalPin").isNotEmpty()

    /** "hide" or "ask". */
    fun mode(): String = if (store.str("parentalMode") == "ask") "ask" else "hide"

    fun autoLockAdult(): Boolean = store.setting("autoLockAdult")?.bool() ?: true

    /** The PIN was entered this session. */
    fun isUnlocked(): Boolean = isEnabled() && session.value

    /** Ends the session unlock. */
    fun lock() {
        session.value = false
    }

    private fun hideActive(): Boolean = isEnabled() && mode() == "hide" && !session.value

    private fun askActive(): Boolean = isEnabled() && mode() == "ask" && !session.value

    // ---- decisions -------------------------------------------------------------------------------

    /**
     * The item or its group is locked (or auto-locked); false while controls are off. For an
     * episode pass the series ref.
     */
    fun isLocked(ref: String, groupName: String): Boolean {
        if (!isEnabled()) return false
        if (store.isLocked(ref)) return true
        if (groupName.isEmpty()) return false
        val p = parseRef(ref) ?: return false
        return groupLockedRaw(p.sourceId, p.kind, groupName)
    }

    fun isGroupLocked(sourceId: String, kind: String, groupName: String): Boolean =
        isEnabled() && groupLockedRaw(sourceId, kind, groupName)

    /** Locked by hand or, with auto-lock on, by its adult name. Ignores whether controls are on. */
    private fun groupLockedRaw(sourceId: String, kind: String, groupName: String): Boolean =
        store.isLocked(groupKey(sourceId, kind, groupName)) || (autoLockAdult() && isAdultGroup(groupName))

    /** Without a catalog group, restore a saved title only when its group cannot be restricted. */
    fun canRestore(sourceId: String, kind: String): Boolean {
        if (isEnabled() && !isUnlocked()) return false
        val prefix = "g:$sourceId:${groupKind(kind)}:"
        return store.keys(Store.HIDDEN).none { it.startsWith(prefix) }
    }

    /**
     * Leave it out of lists: hidden by the user, or locked in Hide mode while the session is
     * locked.
     */
    fun isHidden(ref: String, groupName: String): Boolean {
        if (store.isHidden(ref)) return true
        val p = parseRef(ref)
        if (groupName.isNotEmpty() && p != null && store.isHidden(groupKey(p.sourceId, p.kind, groupName))) return true
        return hideActive() && isLocked(ref, groupName)
    }

    /** Locked in Ask mode and not unlocked this session: ask with a PinDialog, then [checkPin]. */
    fun needsPin(ref: String, groupName: String): Boolean = askActive() && isLocked(ref, groupName)

    /** [needsPin] for opening a whole group. */
    fun groupNeedsPin(sourceId: String, kind: String, groupName: String): Boolean =
        askActive() && groupLockedRaw(sourceId, kind, groupName)

    /** Groups without the ones hidden by the user and, while Hide mode filters, the locked ones. */
    fun filterGroups(groups: List<Group>, sourceId: String, kind: String): List<Group> {
        val hidden = store.keys(Store.HIDDEN)
        val hide = hideActive()
        if (hidden.isEmpty() && !hide) return groups
        val locks = store.keys(Store.LOCKS)
        val adult = hide && autoLockAdult()
        return groups.filter { g ->
            val key = groupKey(sourceId, kind, g.name)
            key !in hidden && !(hide && (key in locks || (adult && isAdultGroup(g.name))))
        }
    }

    /**
     * Items of one group (`groupName` "" for a mixed list such as Favorites) without the hidden
     * ones: none when the group itself is hidden, else each item whose ref is hidden or, in Hide
     * mode, locked.
     */
    fun <T : CatalogItem> filterItems(items: List<T>, sourceId: String, kind: String, groupName: String): List<T> {
        val hidden = store.keys(Store.HIDDEN)
        val hide = hideActive()
        if (hidden.isEmpty() && !hide) return items
        val locks = store.keys(Store.LOCKS)
        if (groupName.isNotEmpty()) {
            val key = groupKey(sourceId, kind, groupName)
            if (key in hidden) return emptyList()
            if (hide && (key in locks || (autoLockAdult() && isAdultGroup(groupName)))) return emptyList()
        }
        if (hidden.isEmpty() && locks.isEmpty()) return items
        return items.filter { item ->
            val r = ref(sourceId, kind, item.id)
            r !in hidden && !(hide && r in locks)
        }
    }

    /** The lock state read once, for deciding the rows of a long list without a Store read each. */
    fun snapshot(): LockSnapshot = LockSnapshot(isEnabled(), store.keys(Store.LOCKS), autoLockAdult())

    // ---- PIN -------------------------------------------------------------------------------------

    /** Stores the PIN's hash and turns controls on. */
    fun setPin(pin: String) {
        store.setSetting("parentalPin", hash(pin, randomChars(12)))
        store.setSetting("parentalEnabled", true)
        setTries(0, 0)
    }

    /** Controls off: the PIN goes, the locks and options stay. */
    fun clearPin() {
        store.setSetting("parentalPin", "")
        store.setSetting("parentalEnabled", false)
        setTries(0, 0)
        session.value = false
    }

    /**
     * True when the PIN matches; also unlocks the session. A wrong PIN counts towards the lockout:
     * show [pinError] and ask again.
     */
    fun checkPin(pin: String): Boolean {
        if (!verifyPin(pin)) return false
        session.value = true
        return true
    }

    /** The same check without unlocking (for Settings changes). */
    fun verifyPin(pin: String): Boolean {
        val stored = store.str("parentalPin")
        if (stored.isEmpty()) return false
        if (retryAfter() > 0) return false
        if (isValidPin(pin) && matches(pin, stored)) {
            if (failedAttempts() != 0 || lockoutEnd() != 0L) setTries(0, 0)
            return true
        }
        val failed = failedAttempts() + 1
        val secs = lockoutSecs(failed)
        setTries(failed, if (secs > 0) nowSec() + secs else 0)
        return false
    }

    /**
     * Seconds left of a wrong-PIN lockout (0 when there is none). A pause longer than the longest
     * one means the clock went back (a TV starts without the network time): it then ends the
     * longest pause from now, instead of years away with no way to enter the PIN.
     */
    fun retryAfter(): Long {
        val left = lockoutEnd() - nowSec()
        if (left > LOCKOUT_MAX_SECS) {
            setTries(failedAttempts(), nowSec() + LOCKOUT_MAX_SECS)
            return LOCKOUT_MAX_SECS.toLong()
        }
        return left.coerceAtLeast(0)
    }

    /** Wrong PINs in a row so far. */
    fun failedAttempts(): Int = (store.setting("parentalTries") as? JsonObject)?.get("f").int()

    private fun lockoutEnd(): Long = (store.setting("parentalTries") as? JsonObject)?.get("u").num()

    private fun setTries(failed: Int, until: Long) {
        if (failed == 0 && until == 0L && store.setting("parentalTries") == null) return
        store.setSetting("parentalTries", JsonObject(mapOf("f" to JsonPrimitive(failed), "u" to JsonPrimitive(until))))
    }

    /** What to show after a failed [checkPin] or [verifyPin]. */
    fun pinError(): PinError {
        val retry = retryAfter()
        if (retry > 0) return PinError.LockedOut(retry)
        val left = LOCKOUT_AFTER - failedAttempts()
        return if (left >= 1) PinError.TriesLeft(left) else PinError.Wrong
    }
}
