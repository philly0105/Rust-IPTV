// The private import file (docs/design.md, Private import), in the Roku channel's format: a list of
// sources, or { "sources": [...], "relay": { "url", "key", "sourceName" | "sourceId" } }. The app
// reads it once from its external files folder and deletes it; the relay settings are kept in the
// Store's private settings (setting `relay`). Nothing here logs a value of the file.
package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

object Import {
    /** What an import did: sources added now, and the relay settings (null when off). */
    data class Result(val added: Int, val relay: RelaySettings?)

    /**
     * Reads the file's text: adds each source unless a saved source has the same type, address and
     * user, and saves the file's relay settings in place of any earlier ones (none in the file turns
     * the relay off). Null when the text is not an import file; nothing is changed then.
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
        var raw = relayObj?.let { RelayRaw(it["url"].text(), it["key"].text(), it["sourceId"].text(), it["sourceName"].text()) }
        if (raw != null && raw.sourceId.isEmpty()) {
            // Bind the file's name to the saved account with the same server and login, so the
            // relay keeps working when the user renames the account.
            val name = raw.sourceName.trim().lowercase()
            val named = raws.firstOrNull { it.type == "xtream" && name.isNotEmpty() && it.name.trim().lowercase() == name }
            val saved = named?.let { n -> store.sources().lastOrNull { sourceKey(it) == sourceKey(n) } }
            if (saved != null) raw = raw.copy(sourceId = saved.id)
        }
        store.setSetting(
            "relay",
            JsonObject(
                if (raw == null) {
                    emptyMap()
                } else {
                    mapOf(
                        "url" to JsonPrimitive(raw.url),
                        "key" to JsonPrimitive(raw.key),
                        "sourceId" to JsonPrimitive(raw.sourceId),
                        "sourceName" to JsonPrimitive(raw.sourceName),
                    )
                },
            ),
        )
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
