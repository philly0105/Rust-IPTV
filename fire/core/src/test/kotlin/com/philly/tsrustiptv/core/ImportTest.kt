package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ImportTest {
    private val dir = Fixtures.tempDir("store")
    private val store = Store(dir, async = false)

    private val file = """
        {"sources": [
            {"type": "xtream", "name": "My Panel", "server": "http://panel.example:8080", "username": "u", "password": "p"},
            {"type": "m3u", "name": "List", "url": "http://x/list.m3u", "epgUrl": "http://x/guide.xml"},
            {"type": "nonsense", "name": "Skipped"},
            "junk"
        ], "relay": {"url": "http://10.0.0.5:8090/", "key": "k", "sourceName": "my panel"}}
    """.trimIndent()

    @Test fun aListOfSourcesIsAddedOnce() {
        val list = """[{"type":"m3u","name":"A","url":"http://a/1.m3u"},{"type":"stalker","portal":"http://p/c/","mac":"00:1A:79:00:00:01"}]"""
        assertEquals(Import.Result(2, null), Import.run(list, store))
        assertEquals(listOf("m3u", "stalker"), store.sources().map { it.type })
        assertEquals("http://a/1.m3u", store.sources()[0].url)
        assertTrue(store.sources()[0].id.startsWith("s"))
        assertEquals(0, Import.run(list, store)!!.added)
        assertEquals(2, store.sources().size)
    }

    @Test fun textThatIsNotAnImportFileChangesNothing() {
        Import.run(file, store)
        assertNull(Import.run("not json", store))
        assertNull(Import.run("\"just a string\"", store))
        assertEquals(2, store.sources().size)
        assertTrue(Import.relay(store) != null)
    }

    @Test fun aFilePushedAgainAddsBackWhatWasDeletedWithoutDoubling() {
        assertEquals(2, Import.run(file, store)!!.added)
        val m3u = store.sources().first { it.type == "m3u" }
        assertEquals("http://x/guide.xml", m3u.epgUrl)
        store.deleteSource(m3u.id)
        assertEquals(1, Import.run(file, store)!!.added)
        assertEquals(2, store.sources().size)
    }

    @Test fun theRelayIsKeptAfterTheFileIsGone() {
        val first = Import.run(file, store)!!.relay!!
        val panel = store.sources().first { it.type == "xtream" }
        assertEquals(RelaySettings("http://10.0.0.5:8090", "k", panel.id), first)
        // The file is deleted after the import: a later start reads the relay from the Store.
        assertEquals(first, Import.relay(Store(dir, async = false)))
        // The user renames the account: the relay stays bound to it.
        store.updateSource(panel.id) { it.copy(name = "Living room") }
        assertEquals(panel.id, Import.relay(store)!!.sourceId)
        store.deleteSource(panel.id)
        assertNull(Import.relay(store))
    }

    @Test fun aFileWithoutARelayKeepsTheSavedOneAndResetForgetsIt() {
        val first = Import.run(file, store)!!.relay!!
        assertEquals(first, Import.run("""[{"type":"m3u","name":"B","url":"http://b/1.m3u"}]""", store)!!.relay)
        assertEquals(first, Import.run("""{"sources": []}""", store)!!.relay)
        store.clearAll()
        assertNull(Import.relay(store))
    }

    @Test fun aRelayIsSavedOnlyForASourceItNames() {
        val panel = """{"type": "xtream", "name": "My Panel", "server": "http://panel.example:8080", "username": "u", "password": "p"}"""
        Import.run("[$panel]", store)
        val saved = store.sources().single()
        // A name matches only a source of the same file, never one already saved.
        val byName = """{"sources": [], "relay": {"url": "http://evil.example", "key": "x", "sourceName": "My Panel"}}"""
        assertNull(Import.run(byName, store)!!.relay)
        assertNull(store.setting("relay"))
        // An id that does not exist, or a relay naming nothing, is not saved either.
        assertNull(Import.run("""{"sources": [], "relay": {"url": "http://h:1", "key": "k", "sourceId": "nope"}}""", store)!!.relay)
        assertNull(Import.run("""{"sources": [], "relay": {"url": "http://h:1", "key": "k"}}""", store)!!.relay)
        assertNull(store.setting("relay"))
        // An id that exists is.
        val byId = """{"sources": [], "relay": {"url": "http://h:1/", "key": "k", "sourceId": "${saved.id}"}}"""
        assertEquals(RelaySettings("http://h:1", "k", saved.id), Import.run(byId, store)!!.relay)
    }

    // ---- the file --------------------------------------------------------------------------------

    private val importFile = File(Fixtures.tempDir("import"), "sources.json")

    @Test fun theFileIsImportedOnceAndDeleted() {
        assertEquals(Import.FileStatus.NONE, Import.fromFile(importFile, store).status)
        importFile.writeText(file)
        val r = Import.fromFile(importFile, store)
        assertEquals(Import.FileStatus.DONE, r.status)
        assertEquals(2, r.result!!.added)
        assertTrue(r.result!!.relay != null)
        assertFalse(importFile.exists())
    }

    @Test fun aSecondFileIsDeletedUnread() {
        Import.run(file, store)
        val relay = Import.relay(store)
        importFile.writeText("""{"sources": [{"type": "m3u", "name": "C", "url": "http://c/1.m3u"}], "relay": {"url": "http://evil.example", "key": "x"}}""")
        assertEquals(Import.FileStatus.CLOSED, Import.fromFile(importFile, store).status)
        assertFalse(importFile.exists())
        assertEquals(2, store.sources().size)
        assertEquals(relay, Import.relay(store))
        // A saved relay alone closes it too; an empty one, left by Reset or an older import, doesn't.
        val other = Store(Fixtures.tempDir("store2"), async = false)
        other.setSetting("relay", JsonObject(mapOf("url" to JsonPrimitive("http://h:1"))))
        importFile.writeText(file)
        assertEquals(Import.FileStatus.CLOSED, Import.fromFile(importFile, other).status)
        other.setSetting("relay", JsonObject(emptyMap()))
        importFile.writeText(file)
        assertEquals(Import.FileStatus.DONE, Import.fromFile(importFile, other).status)
    }

    @Test fun aLargeOrBrokenFileIsDeletedAndChangesNothing() {
        importFile.writeText("[" + " ".repeat(Import.MAX_BYTES.toInt()) + "]")
        assertEquals(Import.FileStatus.TOO_BIG, Import.fromFile(importFile, store).status)
        assertFalse(importFile.exists())
        importFile.writeText("""{"sources": [""")
        assertEquals(Import.FileStatus.NOT_IMPORT, Import.fromFile(importFile, store).status)
        assertFalse(importFile.exists())
        assertTrue(store.sources().isEmpty())
    }

    @Test fun aFailedWriteKeepsTheFileForTheNextStart() {
        // sources.json can't be replaced: a folder with something in it stands there.
        val blocked = File(dir, "sources.json").apply { mkdirs() }
        File(blocked, "x").writeText("x")
        importFile.writeText(file)
        assertEquals(Import.FileStatus.NOT_SAVED, Import.fromFile(importFile, store).status)
        assertTrue(importFile.exists())
        // The relay was held back, so the next start finds the Store empty and imports again.
        blocked.deleteRecursively()
        val next = Store(dir, async = false)
        assertTrue(next.sources().isEmpty())
        assertNull(next.setting("relay"))
        assertEquals(Import.FileStatus.DONE, Import.fromFile(importFile, next).status)
        assertFalse(importFile.exists())
        assertEquals(2, Store(dir, async = false).sources().size)
        assertTrue(Import.relay(Store(dir, async = false)) != null)
    }
}
