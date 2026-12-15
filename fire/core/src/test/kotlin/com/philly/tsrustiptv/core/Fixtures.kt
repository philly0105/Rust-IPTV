package com.philly.tsrustiptv.core

import kotlinx.serialization.json.JsonElement
import java.io.File
import java.nio.file.Files

/**
 * The Roku channel's shared provider samples (`roku/tests/fixtures`), reached through the
 * `fixtures` system property that `core/build.gradle.kts` sets:
 *
 *     http.on("get_live_streams", body = Fixtures.text("xtream/live-streams-1.json"))
 */
object Fixtures {
    val root: File = File(System.getProperty("fixtures") ?: error("the fixtures system property is not set"))

    fun file(path: String): File = File(root, path)

    fun text(path: String): String = file(path).readText()

    fun bytes(path: String): ByteArray = file(path).readBytes()

    fun json(path: String): JsonElement = Model.json.parseToJsonElement(text(path))

    /** A fresh temp folder, removed when the JVM exits. */
    fun tempDir(prefix: String = "tsr"): File =
        Files.createTempDirectory(prefix).toFile().also { dir -> Runtime.getRuntime().addShutdownHook(Thread { dir.deleteRecursively() }) }
}

/**
 * A store, cache and catalog in temp folders, with the demo source saved. `http` answers the
 * routes a test adds; `relay` is what the catalog sees as the install's relay settings.
 */
class TestApp(registry: ProviderRegistry = ProviderRegistry.default(), searchEngine: SearchEngine = CatalogSearch) {
    val http = FakeHttp()
    val store = Store(Fixtures.tempDir("store"), async = false)
    val cache = Cache(Fixtures.tempDir("cache"))
    val parental = Parental(store)
    var relay: RelaySettings? = null
    val catalog = Catalog(store, cache, http, parental, registry, searchEngine, relay = { relay })
    val env = ProviderEnv(http, cache, store)

    init {
        store.saveSource(demoSource())
    }
}
