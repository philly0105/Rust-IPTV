// The read-time rules of the Streaming index (streaming area, contract B section 6): which copies
// of a merged title a list may show, which of them are behind the PIN, and which copy a title
// shows. They are applied per copy whenever a list is read, never at build time, so a hidden copy
// never hides a title another category still offers, a PIN typed or a lock added shows at the
// next read, and nothing of a locked title leaves the index before the PIN.
package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive

/**
 * The Store and parental state read once for one query, then applied to many copies without a
 * Store read each (the Store takes a lock on every read). Build a new one per call: a rule read
 * a second ago may already be stale.
 */
internal class ReadRules(store: Store, parental: Parental) {
    /** Saved sources by their position in the Store; copies of a source not in it drop out. */
    val sourceOrder: Map<String, Int> = store.sources().withIndex().associate { (i, s) -> s.id to i }

    /** Services the user hid from the wall (part C's SettingsModel.HIDDEN_SERVICES). Their own screen still answers. */
    val hiddenServices: Set<String> = readHiddenServices(store)

    /** The Categories language setting: "english" (the default) or "all". */
    val groupLanguage: String = store.str("groupLanguage")

    /** Item refs and group keys the user hid. */
    private val hidden: Set<String> = store.keys(Store.HIDDEN)

    private val locks: Set<String> = store.keys(Store.LOCKS)
    private val enabled = parental.isEnabled()
    private val unlocked = parental.isUnlocked()
    private val autoAdult = parental.autoLockAdult()

    /** Locked titles leave lists (Hide mode, session locked). */
    val hideMode: Boolean = enabled && parental.mode() == "hide" && !unlocked

    /** Locked titles stay in lists behind the padlock (any mode, session locked: in Hide mode they are not visible anyway). */
    private val askLocks: Boolean = enabled && !unlocked

    private val snap = parental.snapshot()

    /** Per group key: locked by hand or by its adult name. Group names repeat across thousands of copies. */
    private val groupLocks = HashMap<String, Boolean>()

    val englishOnly: Boolean get() = groupLanguage != "all"

    /**
     * The group-level rule (what Parental.filterGroups computes, plus Streaming's category language
     * rule): the source is saved, the category's language is shown, its group key is not hidden,
     * and it is not locked while Hide mode filters.
     */
    fun groupVisible(group: GroupRow, sourceId: String): Boolean {
        if (sourceId !in sourceOrder) return false
        if (!StreamingGroups.shown(group.l, groupLanguage)) return false
        val key = Parental.groupKey(sourceId, group.k, group.n)
        if (key in hidden) return false
        return !(hideMode && groupLocked(key, group.n))
    }

    /**
     * One copy may be listed: its group is visible, the copy passes the language rule (part A 2.4:
     * under English only a copy the build marked non-English is out), its ref is not hidden, and it
     * is not locked while Hide mode filters.
     */
    fun visible(copy: CopyRow, group: GroupRow, sourceId: String, kind: String): Boolean {
        if (!groupVisible(group, sourceId)) return false
        return itemVisible(copy, sourceId, kind)
    }

    /** [visible] with the group's answer already known to be true. */
    fun itemVisible(copy: CopyRow, sourceId: String, kind: String): Boolean {
        if (englishOnly && copy.ne) return false
        if (hidden.isEmpty() && !hideMode) return true
        val r = ref(sourceId, kind, copy.i)
        if (r in hidden) return false
        return !(hideMode && r in locks)
    }

    /** The copy is behind the PIN: controls on, the session locked, and the copy or its group locked. */
    fun locked(copy: CopyRow, group: GroupRow, sourceId: String, kind: String): Boolean {
        if (!askLocks) return false
        val r = ref(sourceId, kind, copy.i)
        if (r in locks) return true
        return snap.isLocked(r, group.n)
    }

    /** The copy's rank for choosing the shown copy (part A 4.4), with the source's position in the Store. */
    fun rank(copy: CopyRow, group: GroupRow, sourceId: String): Long =
        TitleMerge.rank(group.l, FacetSet(group.f), (sourceOrder[sourceId] ?: Int.MAX_VALUE).toLong(), group.gi.toLong(), copy.o.toLong())

    /**
     * The item refs that take a title out of counts: hidden ones, and in Hide mode locked ones.
     * Only movie and series refs of a saved source: refs.bin holds nothing else, so a hidden live
     * channel or episode (the Store keeps up to 1,000 hidden keys) costs no lookup at all.
     */
    fun itemRefs(): Set<String> {
        val out = LinkedHashSet<String>()
        for (k in hidden) if (indexable(k)) out += k
        if (hideMode) for (k in locks) if (indexable(k)) out += k
        return out
    }

    private fun indexable(key: String): Boolean {
        if (key.startsWith("g:")) return false
        val p = parseRef(key) ?: return false
        return (p.kind == Kind.MOVIE || p.kind == Kind.SERIES) && p.sourceId in sourceOrder
    }

    /**
     * A saved entry's own copy under the parental rules alone (contract INDEX, amendments after
     * review round 1, section 5): `refs` are the entry's ref and, for an episode, its series ref;
     * `kind` is the indexed kind (movie or series) and `groupName` the cleaned name of the group
     * that holds the copy ("" when unknown). The language rule is not asked: a position the user
     * saved stays theirs whatever the Categories setting says.
     */
    fun savedVerdict(refs: List<String>, sourceId: String, kind: String, groupName: String): SavedVerdict {
        if (sourceId !in sourceOrder) return SavedVerdict.HIDDEN
        if (refs.any { it in hidden }) return SavedVerdict.HIDDEN
        val key = if (groupName.isEmpty()) null else Parental.groupKey(sourceId, kind, groupName)
        if (key != null && key in hidden) return SavedVerdict.HIDDEN
        val locked = refs.any { it in locks } || (key != null && groupLocked(key, groupName))
        if (!locked || !enabled || unlocked) return SavedVerdict.SHOWN
        return if (hideMode) SavedVerdict.HIDDEN else SavedVerdict.LOCKED
    }

    private fun groupLocked(key: String, name: String): Boolean =
        groupLocks.getOrPut(key) { key in locks || (autoAdult && Parental.isAdultGroup(name)) }

    /** What the parental rules make of a saved entry's own copy. */
    enum class SavedVerdict { SHOWN, LOCKED, HIDDEN }

    companion object {
        /** The Store setting part C writes: a JSON array of ServiceId.id strings. */
        const val HIDDEN_SERVICES = "streamingHidden"

        /** Absent, or anything but an array, reads as none hidden. */
        fun readHiddenServices(store: Store): Set<String> {
            val value = store.setting(HIDDEN_SERVICES) as? JsonArray ?: return emptySet()
            return value.mapNotNullTo(HashSet()) { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
        }
    }
}
