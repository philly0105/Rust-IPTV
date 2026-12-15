package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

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

    @Test fun aNewFileWithoutARelayTurnsItOffAndResetForgetsIt() {
        Import.run(file, store)
        assertNull(Import.run("""[{"type":"m3u","name":"B","url":"http://b/1.m3u"}]""", store)!!.relay)
        assertNull(Import.relay(store))
        Import.run(file, store)
        store.clearAll()
        assertNull(Import.relay(store))
    }
}
