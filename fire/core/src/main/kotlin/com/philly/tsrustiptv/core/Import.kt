// The private import file (docs/design.md, Private import), in the Roku channel's format: a list of
// sources, or { "sources": [...], "relay": { "url", "key", "sourceName" | "sourceId" } }. The app
// reads it from its external files folder only while it has no sources and no relay (first run, or
// after Reset), and deletes it; the relay settings are kept in the Store's private settings
// (setting `relay`). Nothing here logs a value of the file.
package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.io.IOException

object Import {
    /** What an import did: sources added now, and the relay settings (null when off). */
    data class Result(val added: Int, val relay: RelaySettings?)

    /** A larger file is not an import file and is not read. */
    const val MAX_BYTES = 1L shl 20

    /** What [fromFile] did with the file. */
    enum class FileStatus {
        /** There is no file. */
        NONE,

        /** The app already has sources or a relay: deleted unread. */
        CLOSED,

        /** Over [MAX_BYTES]: deleted unread. */
        TOO_BIG,

        /** It could not be read: left in place. */
        UNREADABLE,

        /** Not an import file: deleted, nothing changed. */
        NOT_IMPORT,

        /** Imported, but the Store failed to write it: left in place for the next start. */
        NOT_SAVED,

        /** Imported and deleted. */
        DONE,
    }

    data class FileResult(val status: FileStatus, val result: Result? = null)

    /**
     * The import file of a private install. It is read only while the Store has no sources and no
     * relay settings, because on Fire OS 7 any app with storage permission can write the folder.
     * The file is deleted whenever it was read, and also unread when it is too large or the Store is
     * not empty, so credentials don't stay on shared storage. It is kept only when the Store could
     * not write the import: the Store is then still empty at the next start, which reads it again.
     */
    fun fromFile(file: File, store: Store): FileResult {
        if (!file.isFile) return FileResult(FileStatus.NONE)
        if (store.sources().isNotEmpty() || !(store.setting("relay") as? JsonObject).isNullOrEmpty()) {
            file.delete()
            return FileResult(FileStatus.CLOSED)
        }
        if (file.length() > MAX_BYTES) {
            file.delete()
            return FileResult(FileStatus.TOO_BIG)
        }
        val text = try {
            file.readText(Charsets.UTF_8)
        } catch (e: IOException) {
            return FileResult(FileStatus.UNREADABLE)
        }
        val result = run(text, store)
        if (result == null) {
            file.delete()
            return FileResult(FileStatus.NOT_IMPORT)
        }
        if (!store.persisted(Store.SOURCES, Store.SETTINGS)) return FileResult(FileStatus.NOT_SAVED, result)
        file.delete()
        return FileResult(FileStatus.DONE, result)
    }

    /**
     * Reads the file's text: adds each source unless a saved source has the same type, address and
     * user. The file's relay settings replace earlier ones only when they name a source: one the
     * file supplies (by `sourceName`) or a saved one (by `sourceId`); a file without a relay, or with
     * one that names no source, leaves the saved relay as it is. Null when the text is not an import
     * file; nothing is changed then.
     */
    fun run(text: String, store: Store): Result? {
        val parsed = try {
            Model.json.parseToJsonElement(text)
        } catch (e: Exception) {
            return null
        }
        val list: List<JsonElement> = when (parsed) {
            is JsonArray -> parsed
            is JsonObject -> parsed["sources"].arr()
            else -> return null
        }
        val raws = list.filterIsInstance<JsonObject>().map(::sourceOf)

        var added = 0
        val have = store.sources().map(::sourceKey).toHashSet()
        for (src in raws) {
            if (src.type in Model.sourceTypes && have.add(sourceKey(src)) && store.saveSource(src)) added++
        }

        val relayObj = (parsed as? JsonObject)?.get("relay") as? JsonObject
        // The relay goes to disk only after the sources did: a failed write leaves no relay behind,
        // so the next start still finds the Store empty and imports again.
        if (relayObj != null && store.persisted(Store.SOURCES)) {
            var raw = RelayRaw(relayObj["url"].text(), relayObj["key"].text(), relayObj["sourceId"].text(), "")
            if (raw.sourceId.isEmpty()) {
                // Bind the file's name to the saved account with the same server and login, so the
                // relay keeps working when the user renames the account. Only a source of this file:
                // a bare name could match any saved account.
                val name = relayObj["sourceName"].text().trim().lowercase()
                val named = raws.firstOrNull { it.type == "xtream" && name.isNotEmpty() && it.name.trim().lowercase() == name }
                val saved = named?.let { n -> store.sources().lastOrNull { sourceKey(it) == sourceKey(n) } }
                if (saved != null) raw = raw.copy(sourceId = saved.id)
            }
            val cfg = if (raw.sourceId.isNotEmpty()) Relay.config(raw, store.sources()) else null
            if (cfg != null) {
                store.setSetting(
                    "relay",
                    JsonObject(mapOf("url" to JsonPrimitive(cfg.url), "key" to JsonPrimitive(cfg.key), "sourceId" to JsonPrimitive(cfg.sourceId))),
                )
            }
        }
        return Result(added, relay(store))
    }

    /** The saved relay settings checked against the saved sources: null when off or its source is gone. */
    fun relay(store: Store): RelaySettings? {
        val o = store.setting("relay") as? JsonObject ?: return null
        if (o.isEmpty()) return null
        return Relay.config(RelayRaw(o["url"].text(), o["key"].text(), o["sourceId"].text(), o["sourceName"].text()), store.sources())
    }

    private fun sourceOf(raw: JsonObject): Source {
        fun f(key: String) = raw[key].text()
        return newSource(f("type")).copy(
            name = f("name"), url = f("url"), epgUrl = f("epgUrl"), server = f("server"), username = f("username"),
            password = f("password"), portal = f("portal"), mac = f("mac"), userAgent = f("userAgent"),
        )
    }

    /** Two sources with the same key are the same account. */
    fun sourceKey(s: Source): String = (s.type + "|" + s.server + s.portal + s.url + "|" + s.username + s.mac).lowercase()
}
