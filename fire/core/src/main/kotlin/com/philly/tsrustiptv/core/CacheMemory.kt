// What the catalog cache keeps decoded in memory (docs/design.md, Cache, In memory): meta, group
// lists, Recently added, info files and the group files screens open through the Catalog worker.
// One list in order of use, bounded by an estimate of the bytes its values hold, so the heap of a
// Fire TV Stick never carries more than a few megabytes of catalog. Cache.kt decides what goes in
// and tells this class about every write.
//
// Keys are "{source folder}/{file name}". A value is shared by every reader, so it must be
// immutable: Cache wraps the lists it puts here. A value is kept with its file's size and time
// and answers only while the file still has both, so a file that vanished or that something wrote
// without telling this class is read again.
package com.philly.tsrustiptv.core

internal class CacheMemory(val maxBytes: Long) {
    private class Held(val value: Any, val cost: Long, val length: Long, val modified: Long)

    private val held = LinkedHashMap<String, Held>(64, 0.75f, true)
    private var bytes = 0L

    /** Counts writes of any file: see [stamp]. */
    private var writes = 0L

    /** Per source folder, how often its catalog files changed; `cleared` counts for every source. */
    private val generations = HashMap<String, Long>()
    private var cleared = 0L

    /** True when a value is kept for the file, whatever the file is like by now. */
    @Synchronized fun holds(key: String): Boolean = key in held

    /** The value kept for a file that is `length` bytes long and was last written at `modified`, or null. */
    @Synchronized fun get(key: String, length: Long, modified: Long): Any? {
        val h = held[key] ?: return null
        if (h.length == length && h.modified == modified) return h.value
        held.remove(key)
        bytes -= h.cost
        return null
    }

    /**
     * Taken before a file is read from disk and handed to [put] with what was read: a write that
     * ended in between makes the stamp old, and the value, which may be the file as it was, is not
     * kept.
     */
    @Synchronized fun stamp(): Long = writes

    /**
     * Keeps a value read from disk, with the size and time its file had just before it was
     * read, unless a write ended since `stamp` or its cost is over half the bound (one huge group
     * must not push everything else out). The least recently used values go until the bound
     * holds.
     */
    @Synchronized fun put(key: String, value: Any, cost: Long, stamp: Long, length: Long, modified: Long) {
        if (stamp != writes || cost > maxBytes / 2) return
        held.put(key, Held(value, cost, length, modified))?.let { bytes -= it.cost }
        bytes += cost
        // The value just put is the last in order of use, and the rest is gone before its turn.
        val oldest = held.values.iterator()
        while (bytes > maxBytes && oldest.hasNext()) {
            bytes -= oldest.next().cost
            oldest.remove()
        }
    }

    /** One file of a source was written. `catalog`: it is a catalog file, so [generation] moves. */
    @Synchronized fun wrote(dir: String, name: String, catalog: Boolean) {
        writes++
        held.remove("$dir/$name")?.let { bytes -= it.cost }
        if (catalog) generations[dir] = (generations[dir] ?: 0L) + 1
    }

    /** A source's catalog was replaced or removed. */
    @Synchronized fun wroteSource(dir: String) {
        writes++
        val prefix = "$dir/"
        val each = held.entries.iterator()
        while (each.hasNext()) {
            val e = each.next()
            if (e.key.startsWith(prefix)) {
                bytes -= e.value.cost
                each.remove()
            }
        }
        generations[dir] = (generations[dir] ?: 0L) + 1
    }

    /** Every source's cache was removed. */
    @Synchronized fun wroteAll() {
        writes++
        held.clear()
        bytes = 0
        cleared++
    }

    /** Grows whenever a catalog file of the source changed; never repeats while the app runs. */
    @Synchronized fun generation(dir: String): Long = cleared + (generations[dir] ?: 0L)

    /** The estimated bytes held now. */
    @Synchronized fun bytes(): Long = bytes
}
