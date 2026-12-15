// The private import file (docs/design.md, Private import): `assets/import/sources.json` of a
// private build, in the Roku channel's format. A list of sources, or
// { "sources": [...], "relay": { "url", "key", "sourceName" | "sourceId" } }.
// Nothing here logs a value of the file.
package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.security.MessageDigest

object Import {
    /** What an import did: sources added now, and the relay settings (null when off). */
    data class Result(val added: Int, val relay: RelaySettings?)

    /**
     * Reads the file's text. Its sources are added when the file is new or has changed since the
     * last start (setting `importHash`), each only if no saved source has the same type, address
     * and user. The relay settings are worked out on every start.
     */
    fun run(text: String, store: Store): Result {
        val parsed = try {
            Model.json.parseToJsonElement(text)
        } catch (e: Exception) {
            return Result(0, null)
        }
        val list: List<JsonElement> = when (parsed) {
            is JsonArray -> parsed
            is JsonObject -> parsed["sources"].arr()
            else -> emptyList()
        }
        val raws = list.filterIsInstance<JsonObject>().map(::sourceOf)

        var added = 0
        val hash = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }.take(16)
        if (store.str("importHash") != hash) {
            val have = store.sources().map(::sourceKey).toHashSet()
            for (src in raws) {
                if (src.type in Model.sourceTypes && have.add(sourceKey(src)) && store.saveSource(src)) added++
            }
            store.setSetting("importHash", hash)
        }

        val relayObj = (parsed as? JsonObject)?.get("relay") as? JsonObject ?: return Result(added, null)
        var raw = RelayRaw(relayObj["url"].text(), relayObj["key"].text(), relayObj["sourceId"].text(), relayObj["sourceName"].text())
        val sources = store.sources()
        if (raw.sourceId.isEmpty()) {
            // The user may have renamed the imported account: bind the file's name to the saved
            // account with the same server and login.
            val name = raw.sourceName.trim().lowercase()
            val named = raws.firstOrNull { it.type == "xtream" && name.isNotEmpty() && it.name.trim().lowercase() == name }
            val saved = named?.let { n -> sources.lastOrNull { sourceKey(it) == sourceKey(n) } }
            if (saved != null) raw = raw.copy(sourceId = saved.id)
        }
        return Result(added, Relay.config(raw, sources))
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
