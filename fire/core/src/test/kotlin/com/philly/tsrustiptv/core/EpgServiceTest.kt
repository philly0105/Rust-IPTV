package com.philly.tsrustiptv.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.io.RandomAccessFile
import java.util.Calendar
import java.util.TimeZone
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPOutputStream

/**
 * Port of the worker half of roku/tests/epg.test.brs (an XMLTV ingest read in small chunks,
 * provider listings and their 6-hour cache) and of roku/tests/epg-task.test.brs (the ops through
 * the demo source, when an ingest starts by itself, the Xtream switch). The Roku worker's request
 * queue and cancel op have no counterpart: callers are coroutines.
 */
class EpgServiceTest {
    private fun service(app: TestApp) = EpgService(app.catalog, app.cache, app.store, app.http).apply { autoIngest = false }

    /** Never on a half-hour boundary, so "the programme on now" has one answer. */
    private fun steadyNow(): Long = nowSec().let { if (it % 1800 == 0L) it + 1 else it }

    /** "YYYYMMDDHHMMSS +0000" for a unix time. */
    private fun xmltvTime(sec: Long): String {
        val c = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = sec * 1000 }
        return "%04d%02d%02d%02d%02d%02d +0000".format(
            c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH),
            c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), c.get(Calendar.SECOND),
        )
    }

    /** Half-hour programmes from 30 hours ago to 5 hours ahead for two guide channels and one stranger. */
    private fun guideXml(now: Long): String = buildString {
        val slot = now - now % 1800
        append("<?xml version=\"1.0\"?>\n<tv>\n")
        append("<channel id=\"bbc1.uk\"><display-name>BBC One</display-name></channel>\n")
        append("<channel id=\"sky-s1\"><display-name>Sky Sports 1</display-name></channel>\n")
        for (i in -60..10) {
            val times = "start=\"${xmltvTime(slot + i * 1800)}\" stop=\"${xmltvTime(slot + (i + 1) * 1800)}\""
            append("<programme $times channel=\"bbc1.uk\"><title>B $i</title><desc>About é</desc></programme>\n")
            append("<programme $times channel=\"sky-s1\"><title>S $i</title></programme>\n")
            append("<programme $times channel=\"other\"><title>O</title></programme>\n")
        }
        append("</tv>\n")
    }

    private fun gzip(text: String): ByteArray =
        ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(text.toByteArray(Charsets.UTF_8)) } }.toByteArray()

    /** A catalog with three channels: one with a tvg-id, one only matchable by name, one with no guide. */
    private fun writeCatalog(app: TestApp, sourceId: String): List<Channel> {
        val channels = listOf(
            Channel(id = "c1", name = "BBC One HD", epgId = "BBC1.uk", archive = true, archiveDays = 1),
            Channel(id = "c2", name = "UK | Sky Sports 1"),
            Channel(id = "c3", name = "Nothing TV", epgId = "none.id"),
        )
        val w = app.cache.beginSync(sourceId)
        w.putGroups(Kind.LIVE, listOf(Group("g1", "News", 3, Kind.LIVE)))
        w.putItems(Kind.LIVE, 0, channels)
        assertTrue(w.commit(Counts(live = 3)))
        return channels
    }

    @Test fun ingestFiles() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "epgtest", type = "m3u", epgUrl = "http://guide/x.xml")
        app.store.saveSource(source)
        val channels = writeCatalog(app, source.id)
        val now = steadyNow()
        val xml = guideXml(now)
        val dir = Fixtures.tempDir("guide")
        val file = File(dir, "guide.xml").apply { writeText(xml) }

        svc.chunkSize = 97
        var job = svc.beginIngest(source.id, now)
        assertEquals("channels to match", 3, job.channelCount)
        var reports = 0
        var lastDone = 0L
        val priority = Thread.currentThread().priority
        assertTrue(svc.ingestFile(job, file) { done, total ->
            reports++
            lastDone = done
            assertEquals(file.length(), total)
            assertEquals("the parse gives way to the screens", Thread.MIN_PRIORITY, Thread.currentThread().priority)
        }.isOk)
        assertEquals("and hands the thread back as it was", priority, Thread.currentThread().priority)
        assertTrue("parse progress reported", reports > 10)
        assertEquals("progress ends at the file's size", file.length(), lastDone)
        assertEquals("two channels kept", setOf("bbc1.uk", "sky-s1"), job.blocks.keys)
        val key = Epg.urlKey(Epg.xmltvUrls(source, false))
        val committed = svc.commitIngest(job, key).getOrNull()!!
        assertEquals(2, committed.channels)
        // 48 (now - 1 day) + 11 programmes per channel, give or take the window edges
        assertTrue("programmes kept", committed.programmes in 110..124)
        assertEquals("the generation is one file", listOf("guide.bin"), job.dir.list()!!.toList())
        svc.chunkSize = 256 * 1024

        svc.dropMemory()
        val idx = svc.readIndex(source.id)
        assertNotNull("index read back", idx)
        val data = svc.rangeAt(source.id, channels, now - 3600, now + 3600, true, 12, now).getOrNull()!!
        val bbc = data["c1"]!!
        assertEquals("range by tvg-id", 5, bbc.size)
        assertTrue("sorted", bbc[0].start < bbc[1].start)
        assertEquals("About é", bbc[0].desc)
        assertEquals("range by name", 5, data["c2"]!!.size)
        assertEquals("no guide", emptyList<Programme>(), data["c3"])
        assertEquals("nothing was asked of the network", 0, app.http.calls.size)

        val nn = svc.nowNextAt(source.id, channels, true, 12, now).getOrNull()!!
        val on = nn["c1"]!!.now!!
        assertTrue(on.start <= now && on.stop > now)
        assertEquals(on.stop, nn["c1"]!!.next!!.start)
        assertEquals(NowNext(), nn["c3"])

        // tvg-shift moves a channel's programmes.
        val shifted = svc.rangeAt(source.id, listOf(channels[0].copy(tvgShift = "+1")), now - 3600, now + 3600, true, 12, now).getOrNull()!!["c1"]!!
        assertEquals(bbc[0].start, shifted[0].start)
        assertEquals("an hour later, so two slots earlier in the feed", "B -4", shifted[0].title)
        assertEquals("B -2", bbc[0].title)

        // Fresh for this address, stale for another.
        assertFalse(svc.needsIngest(source, now))
        assertTrue("stale after 12 hours", svc.needsIngest(source, now + 43200))
        assertTrue("a new address", svc.needsIngest(source.copy(epgUrl = "http://other/y.xml"), now))
        assertFalse("no xmltv needs no ingest", svc.needsIngest(source.copy(epgUrl = ""), now))
        app.store.saveSource(Source(id = "plain", type = "m3u"))
        assertEquals(IngestResult(skipped = true), svc.ingestNow("plain").getOrNull())
        assertEquals(ErrorCode.NOT_FOUND, svc.ingestNow("nope").errOrNull()?.code)

        // A second generation replaces the first; the old folder goes.
        val oldGen = idx!!.gen
        job = svc.beginIngest(source.id, now + 5, gen = "xsecond")
        assertTrue(svc.ingestFile(job, file).isOk)
        assertTrue(svc.commitIngest(job, key).isOk)
        assertFalse("old generation removed", File(app.cache.epgDir(source.id), oldGen).exists())
        assertEquals("xsecond", svc.readIndex(source.id)!!.gen)

        // A gzipped guide is read (the Roku channel refuses it).
        val packed = File(dir, "guide.xml.gz").apply { writeBytes(gzip(xml)) }
        job = svc.beginIngest(source.id, now, gen = "xpacked")
        assertTrue(svc.ingestFile(job, packed).isOk)
        assertEquals(committed.programmes, job.programmes)
        svc.abortIngest(job)

        // A cut-off download fails and keeps nothing, packed or not.
        val cut = File(dir, "cut.xml").apply { writeText(xml.take(xml.length / 2)) }
        job = svc.beginIngest(source.id, now)
        assertEquals(ErrorCode.PARSE, svc.ingestFile(job, cut).errOrNull()?.code)
        svc.abortIngest(job)
        assertFalse("aborted folder removed", job.dir.exists())
        val cutPacked = File(dir, "cut.xml.gz").apply { writeBytes(gzip(xml).let { it.copyOf(it.size / 2) }) }
        job = svc.beginIngest(source.id, now)
        assertEquals(ErrorCode.PARSE, svc.ingestFile(job, cutPacked).errOrNull()?.code)
        svc.abortIngest(job)
        val html = File(dir, "page.xml").apply { writeText("<html><body>Not found</body></html>") }
        job = svc.beginIngest(source.id, now)
        assertEquals(ErrorCode.FORMAT, svc.ingestFile(job, html).errOrNull()?.code)
        svc.abortIngest(job)

        // A damaged guide file reads as no programmes, not as an error.
        val guide = File(File(app.cache.epgDir(source.id), "xsecond"), "guide.bin")
        guide.writeBytes(guide.readBytes().copyOf(40))
        svc.dropMemory()
        val damaged = svc.rangeAt(source.id, channels, now - 3600, now + 3600, true, 12, now).getOrNull()!!
        assertEquals(listOf(emptyList<Programme>(), emptyList(), emptyList()), channels.map { damaged[it.id] })

        // A cleared cache reads as no guide.
        File(app.cache.epgDir(source.id), "xsecond").deleteRecursively()
        assertNull("vanished guide", svc.readIndex(source.id))
    }

    /**
     * A guide sorted by time, larger than one batch of kept programmes: each channel's programmes
     * lie in several blocks of the guide file and are read back whole and in order.
     */
    @Test fun aChannelInSeveralBlocks() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "epgblocks", type = "m3u", epgUrl = "http://guide/x.xml")
        app.store.saveSource(source)
        val channels = writeCatalog(app, source.id)
        val now = steadyNow()
        val first = now - now % 60 - 20 * 3600
        val each = EpgService.FLUSH_AT * 5 / 8
        val file = File(Fixtures.tempDir("guide"), "guide.xml")
        file.bufferedWriter().use { out ->
            out.append("<tv>\n<channel id=\"sky-s1\"><display-name>Sky Sports 1</display-name></channel>\n")
            for (i in 0 until each) {
                val times = "start=\"${xmltvTime(first + i * 60L)}\" stop=\"${xmltvTime(first + (i + 1) * 60L)}\""
                out.append("<programme $times channel=\"bbc1.uk\"><title>B $i</title></programme>\n")
                out.append("<programme $times channel=\"sky-s1\"><title>S $i</title><desc>é $i</desc></programme>\n")
            }
            out.append("</tv>\n")
        }
        val job = svc.beginIngest(source.id, now)
        assertTrue(svc.ingestFile(job, file).isOk)
        assertTrue("written in more than one batch: no channel's last block is the file's first", job.blocks.values.all { it > 0 })
        assertEquals(2 * each, svc.commitIngest(job, "k").getOrNull()!!.programmes)
        assertEquals(listOf("guide.bin"), job.dir.list()!!.toList())

        svc.dropMemory()
        val data = svc.rangeAt(source.id, channels, first, first + each * 60L, false, 12, now).getOrNull()!!
        assertEquals((0 until each).map { "B $it" }, data["c1"]!!.map { it.title })
        assertEquals((0 until each).map { "S $it" }, data["c2"]!!.map { it.title })
        assertEquals((0 until each).map { "é $it" }, data["c2"]!!.map { it.desc })
        assertEquals((0 until each).map { first + it * 60L }, data["c2"]!!.map { it.start })
    }

    /** A guide kept as a file per channel (the layout before guide.bin) is downloaded again by itself. */
    @Test fun aGuideOfTheOldLayoutIsReplaced() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "epgold", type = "m3u", epgUrl = "http://guide.test/old.xml")
        app.store.saveSource(source)
        val channels = writeCatalog(app, source.id)
        val now = steadyNow()
        val root = app.cache.epgDir(source.id)
        val old = File(root, "xold").apply { mkdirs() }
        File(old, "bbc1~2euk.txt").writeText(Epg.formatLines(listOf(Programme(now - 600, now + 600, "Old"))))
        val key = Epg.urlKey(Epg.xmltvUrls(source, false))
        File(root, "index.json").writeText(
            "{\"at\":$now,\"gen\":\"xold\",\"urlKey\":\"$key\",\"from\":${now - 86400},\"to\":${now + 259200},\"ids\":[\"bbc1.uk\"],\"channels\":1,\"programmes\":1,\"live\":3}",
        )
        assertNull("not read as a guide", svc.readIndex(source.id))
        assertEquals("no guide meanwhile", emptyList<Programme>(), svc.rangeAt(source.id, channels, now - 3600, now + 3600, false, 12, now).getOrNull()!!["c1"])
        assertTrue("due at once, though it is fresh by its age", svc.needsIngest(source, now))

        app.http.on("old.xml", body = guideXml(now))
        assertTrue("an ask starts the download", svc.maybeIngest(source, now))
        assertEquals(2, svc.ingestNow(source.id).getOrNull()!!.channels)
        assertFalse("the old generation is gone", old.exists())
        assertEquals(5, svc.rangeAt(source.id, channels, now - 3600, now + 3600, false, 12, now).getOrNull()!!["c1"]!!.size)
    }

    /** What was read last is held in memory by weight, the lists used longest ago let go first. */
    @Test fun memory() = runBlocking {
        fun list(n: Int, text: String = "") = List(n) { Programme(100L + it, 200L + it, text, text) }
        val one = ProgrammeCache.weigh(list(1))
        assertEquals("two bytes a character", one + 2 * 2 * 10, ProgrammeCache.weigh(list(1, "0123456789")))
        val ten = ProgrammeCache.weigh(list(10))
        val cache = ProgrammeCache<String>(3 * ten)
        for (key in listOf("a", "b", "c")) cache.put(key, 0, list(10))
        assertEquals(3 * ten, cache.bytes)
        assertNotNull("a is used", cache.get("a"))
        cache.put("d", 7, list(10))
        assertNull("the one used longest ago went", cache.get("b"))
        assertEquals(listOf(true, true, true), listOf("a", "c", "d").map { cache.get(it) != null })
        assertEquals(7L, cache.get("d")!!.at)
        cache.put("d", 8, list(1))
        assertEquals("a key's new list replaces its old one", 2 * ten + one, cache.bytes)
        cache.put("e", 0, list(25))
        assertEquals("room is made for a heavy list", listOf(false, false, true, true), listOf("a", "c", "d", "e").map { cache.get(it) != null })
        cache.put("e", 0, list(40))
        assertNull("a list heavier than the bound is not held, nor its older self", cache.get("e"))
        assertEquals(one, cache.bytes)

        // The service holds stored guide lists and provider listings in it, within its bound.
        val now = 1704106800L
        val fake = FakeListings(now)
        val app = TestApp(ProviderRegistry(mapOf("xtream" to fake, "demo" to DemoProvider)))
        val svc = service(app)
        app.store.saveSource(Source(id = "epgmem", type = "xtream"))
        val channels = (1..40).map { Channel(id = "$it", name = "Channel $it") }
        var data = svc.rangeAt("epgmem", channels, now - 3600, now + 7200, true, 40, now).getOrNull()!!
        assertEquals(40, fake.calls)
        val key = EpgService.MemKey("epgmem", "", "7")
        val held = svc.mem.get(key)!!
        assertEquals("held as it was fetched", now, held.at)
        assertTrue(svc.mem.bytes in 1..EpgService.MEM_BYTES)
        assertSame("answered from memory", held.list, svc.cachedListing("epgmem", "7", now))
        assertNull("its freshness still counts", svc.cachedListing("epgmem", "7", now + Epg.LISTING_MAX_AGE))
        // Memory only stands in for the file: without the file there is no listing.
        File(app.cache.epgDir("epgmem"), "p-7.json").delete()
        data = svc.rangeAt("epgmem", channels, now - 3600, now + 7200, false, 12, now).getOrNull()!!
        assertEquals(39, data.size)
        assertFalse(data.containsKey("7"))
        // A listing fetched again takes the old one's place.
        svc.rangeAt("epgmem", listOf(channels[0]), now, now + 7200, true, 12, now + 3700)
        assertEquals(41, fake.calls)
        assertEquals(now + 3700, svc.mem.get(EpgService.MemKey("epgmem", "", "1"))!!.at)
        svc.dropMemory()
        assertEquals(0L, svc.mem.bytes)
        assertEquals("read from its file again", 2, svc.cachedListing("epgmem", "2", now)!!.size)
    }

    /** Whether a guide is due is asked after every range; "not yet" is good for a minute. */
    @Test fun dueIsLookedUpOnceAMinute() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "epgdue", type = "m3u", epgUrl = "http://guide.test/due.xml")
        app.store.saveSource(source)
        writeCatalog(app, source.id)
        val now = nowSec()
        app.http.on("due.xml", body = guideXml(now))
        assertEquals(2, svc.ingestNow(source.id).getOrNull()!!.channels)
        assertFalse("fresh", svc.maybeIngest(source, now))

        // The guide goes (say its folder was removed): the next look at the files is a minute on.
        app.cache.epgDir(source.id).deleteRecursively()
        assertTrue(svc.needsIngest(source, now + 30))
        assertFalse("answered without a look", svc.maybeIngest(source, now + 30))
        // A new address is a new question.
        assertTrue(svc.maybeIngest(source.copy(epgUrl = "http://guide.test/due.xml?2"), now + 30))
        svc.ingestNow(source.id)
        app.cache.epgDir(source.id).deleteRecursively()
        assertFalse(svc.maybeIngest(source, now + Epg.INGEST_CHECK_EVERY - 1))
        assertTrue("looked at again after a minute", svc.maybeIngest(source, now + Epg.INGEST_CHECK_EVERY))
        assertEquals(2, svc.ingestNow(source.id).getOrNull()!!.channels)
    }

    /**
     * A guide of two addresses whose second file meets a full disk. The write that failed got some
     * of its bytes in, so no block is sure to lie where the index would say: the generation is not
     * kept, though its first file was read whole, and the guide before it stays.
     */
    @Test fun aGuideWithAFailedWriteIsNotKept() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "epgfull", type = "m3u", epgUrl = "http://guide/a.xml,http://guide/b.xml")
        app.store.saveSource(source)
        val channels = writeCatalog(app, source.id)
        val now = steadyNow()
        val dir = Fixtures.tempDir("guide")
        val first = File(dir, "a.xml").apply { writeText(guideXml(now)) }
        val second = File(dir, "b.xml").apply { writeText(guideXml(now + 7 * 3600).replace("<title>", "<title>Later ")) }
        val before = svc.beginIngest(source.id, now, "xbefore")
        assertTrue(svc.ingestFile(before, first).isOk)
        assertTrue(svc.commitIngest(before, "k").isOk)
        val wanted = svc.rangeAt(source.id, channels, now - 86400, now + 86400, false, 12, now).getOrNull()!!
        assertTrue(wanted["c1"]!!.size > 40 && wanted["c2"]!!.size > 40)

        val job = svc.beginIngest(source.id, now, "xfull")
        assertTrue(svc.ingestFile(job, first).isOk)
        // The disk is full for one write, which gets five of its bytes in, and has room again after it.
        job.out!!.close()
        val file = FileOutputStream(File(job.dir, EpgService.GUIDE_FILE), true)
        var failed = false
        job.out = DataOutputStream(object : OutputStream() {
            override fun write(b: Int) = file.write(b)

            override fun write(b: ByteArray, off: Int, len: Int) {
                if (!failed) {
                    failed = true
                    file.write(b, off, minOf(len, 5))
                    throw IOException("no space left")
                }
                file.write(b, off, len)
            }

            override fun close() = file.close()
        })
        assertEquals(ErrorCode.STORAGE, svc.ingestFile(job, second).errOrNull()?.code)
        assertTrue(failed)
        assertEquals("a good first file does not make it a guide", ErrorCode.STORAGE, svc.commitIngest(job, "k").errOrNull()?.code)
        assertFalse(job.dir.exists())
        svc.dropMemory()
        assertEquals("the guide before it stays", wanted, svc.rangeAt(source.id, channels, now - 86400, now + 86400, false, 12, now).getOrNull()!!)
    }

    @Test fun aGuideReplacedDuringAReadIsReadFromTheNewGeneration() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "epgswap", type = "m3u", epgUrl = "http://guide/x.xml")
        app.store.saveSource(source)
        val channels = writeCatalog(app, source.id)
        val now = steadyNow()
        val dir = Fixtures.tempDir("guide")
        val key = Epg.urlKey(Epg.xmltvUrls(source, false))
        val oldXml = File(dir, "old.xml").apply { writeText(guideXml(now)) }
        val newXml = File(dir, "new.xml").apply { writeText(guideXml(now).replace("<title>S ", "<title>N ")) }
        val first = svc.beginIngest(source.id, now, gen = "xold")
        assertTrue(svc.ingestFile(first, oldXml).isOk)
        assertTrue(svc.commitIngest(first, key).isOk)

        // The read has taken the index and the first channel when an ingest commits a new
        // generation and deletes the old folder; the second channel comes from the new one.
        val oldDir = File(app.cache.epgDir(source.id), "xold")
        val swapping = object : AbstractList<Channel>() {
            override val size = 2

            override fun get(index: Int): Channel {
                if (index == 1 && oldDir.exists()) {
                    val next = svc.beginIngest(source.id, now, gen = "xnew")
                    check(svc.ingestFile(next, newXml).isOk)
                    check(svc.commitIngest(next, key).isOk)
                }
                return channels[index]
            }
        }
        val data = svc.rangeAt(source.id, swapping, now - 3600, now + 3600, true, 12, now).getOrNull()!!
        assertFalse("old generation deleted", oldDir.exists())
        assertEquals("read before the swap", 5, data["c1"]!!.size)
        val sky = data["c2"]!!
        assertEquals("not an empty guide", 5, sky.size)
        assertTrue("from the new generation", sky.all { it.title.startsWith("N ") })
    }

    /**
     * The index names a guide file whose bytes never reached the flash (a power cut after the
     * commit): it counts as missing, so the guide is downloaded again instead of every channel
     * reading as "no guide" until it is 12 hours old.
     */
    @Test fun anUnreadableGuideIsMissing() = runBlocking {
        for (damage in listOf("empty", "zeros", "zeros at the end")) {
            val app = TestApp()
            val svc = service(app)
            val source = Source(id = "epgcut", type = "m3u", epgUrl = "http://guide.test/cut.xml")
            app.store.saveSource(source)
            val channels = writeCatalog(app, source.id)
            val now = steadyNow()
            app.http.on("cut.xml", body = guideXml(now))
            assertEquals(2, svc.ingestNow(source.id).getOrNull()!!.channels)
            val idx = svc.readIndex(source.id)!!
            val file = File(File(app.cache.epgDir(source.id), idx.gen), EpgService.GUIDE_FILE)
            val good = svc.rangeAt(source.id, channels, now - 3600, now + 3600, false, 12, now).getOrNull()!!
            assertEquals(5, good["c1"]!!.size)
            assertFalse("found good just now", svc.maybeIngest(source, now))

            // The block that lies last in the file is lost in each case.
            val size = file.length()
            RandomAccessFile(file, "rw").use {
                it.setLength(if (damage == "zeros at the end") idx.blocks.values.max() else 0)
                if (damage != "empty") it.setLength(size)
            }
            svc.dropMemory()
            assertFalse("not known before a read", svc.needsIngest(source, now))
            val cut = svc.rangeAt(source.id, channels, now - 3600, now + 3600, false, 12, now).getOrNull()!!
            assertTrue("$damage: no channel shows another one's programmes", cut.all { (id, list) -> list.isEmpty() || list == good[id] })
            assertTrue("$damage: a channel of the lost part has none", cut["c1"]!!.isEmpty() || cut["c2"]!!.isEmpty())
            assertNull(damage, svc.readIndex(source.id))
            assertTrue("$damage: due at once, not in a minute", svc.maybeIngest(source, now))
            svc.ingestNow(source.id)
            assertTrue(svc.readIndex(source.id)!!.gen != idx.gen)
            assertEquals("$damage: the new guide answers", good, svc.rangeAt(source.id, channels, now - 3600, now + 3600, false, 12, now).getOrNull()!!)
            assertFalse(svc.needsIngest(source, now))
        }
    }

    @Test fun ingestDownloads() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "dl", type = "m3u", epgUrl = "http://guide.test/a.xml, http://guide.test/b.xml.gz", userAgent = "UA/1")
        app.store.saveSource(source)
        val channels = writeCatalog(app, source.id)
        val now = steadyNow()
        val xml = guideXml(now)
        // The first address has one channel, the gzipped second one the other.
        app.http.on("a.xml", body = xml.lines().filterNot { it.contains("sky-s1") }.joinToString("\n"))
        app.http.onBytes("b.xml.gz", gzip(xml.lines().filterNot { it.contains("bbc1.uk") }.joinToString("\n")))

        assertTrue(svc.hasXmltv(source))
        val first = svc.ingestNow(source.id).getOrNull()!!
        assertEquals(2, first.channels)
        assertFalse(first.fresh)
        assertEquals("both addresses downloaded", 2, app.http.calls.size)
        assertEquals("UA/1", app.http.calls[0].opts.userAgent)
        assertEquals(EpgProgress(source.id, "done", 1, 1, active = false), svc.progress.value)
        assertFalse("the download is gone", File(app.cache.epgDir(source.id), "download.xml").exists())
        val data = svc.range(source.id, channels, now - 3600, now + 3600).getOrNull()!!
        assertEquals(5, data["c1"]!!.size)
        assertEquals("the gzipped guide's channel, matched by name", 5, data["c2"]!!.size)

        // Fresh: nothing is downloaded again unless forced.
        val again = svc.ingestNow(source.id).getOrNull()!!
        assertTrue(again.fresh)
        assertEquals(first.programmes, again.programmes)
        assertEquals(2, app.http.calls.size)
        assertTrue(svc.ingest(source.id, force = true).isOk)
        assertEquals(4, app.http.calls.size)

        // One of two addresses failing still gives a guide; all failing is the last error, and
        // the stored guide stays.
        app.http.on("b.xml.gz", status = 404)
        assertEquals(1, svc.ingestNow(source.id, force = true).getOrNull()!!.channels)
        app.http.fail("a.xml")
        assertEquals(ErrorCode.NOT_FOUND, svc.ingestNow(source.id, force = true).errOrNull()?.code)
        assertEquals(EpgProgress(source.id, "error", active = false, code = ErrorCode.NOT_FOUND), svc.progress.value)
        assertNotNull(svc.ingestFailedAt[source.id])
        assertEquals("the guide from before is still served", 5, svc.range(source.id, channels, now - 3600, now + 3600).getOrNull()!!["c1"]!!.size)

        // A synced source with no live channels has nothing to match a guide against.
        app.store.saveSource(Source(id = "bare", type = "m3u", epgUrl = "http://guide.test/a.xml"))
        app.cache.beginSync("bare").apply { putGroups(Kind.LIVE, emptyList()) }.commit(Counts())
        assertEquals(ErrorCode.NOT_FOUND, svc.ingestNow("bare").errOrNull()?.code)

        // With no catalog yet (a sync is on its way) there is nothing to match either, and that is
        // no failure: no error, no retry delay, no download.
        app.store.saveSource(Source(id = "unsynced", type = "m3u", epgUrl = "http://guide.test/a.xml"))
        val calls = app.http.calls.size
        val shown = svc.progress.value
        assertEquals(IngestResult(skipped = true), svc.ingestNow("unsynced").getOrNull())
        assertNull(svc.ingestFailedAt["unsynced"])
        assertEquals(calls, app.http.calls.size)
        assertEquals("no progress published", shown, svc.progress.value)
    }

    /** An Xtream catalog loads its groups on demand: the guide follows what is loaded. */
    @Test fun lazyCatalog() = runBlocking {
        val now = 1704106800L
        val fake = FakeListings(now)
        val app = TestApp(ProviderRegistry(mapOf("xtream" to fake, "demo" to DemoProvider)))
        val svc = service(app)
        val source = Source(id = "lazy", type = "xtream", epgUrl = "http://guide.test/x.xml")
        app.store.saveSource(source)
        app.http.on("x.xml", body = guideXml(nowSec()))
        val news = listOf(Channel(id = "c1", name = "BBC One HD", epgId = "BBC1.uk"))
        val sport = listOf(Channel(id = "c2", name = "UK | Sky Sports 1"), Channel(id = "c9", name = "Local Nine"))
        val w = app.cache.beginSync(source.id)
        w.putGroups(
            Kind.LIVE,
            listOf(
                Group("1", "News", -1, Kind.LIVE, lazy = true),
                Group("2", "Sport", -1, Kind.LIVE, lazy = true),
                Group("3", "AR | Arabic", -1, Kind.LIVE, lazy = true),
            ),
        )
        assertTrue(w.commit(Counts()) { it.copy(lazy = true) })

        // No group loaded: skipped, not a failure.
        assertEquals(IngestResult(skipped = true), svc.ingestNow(source.id).getOrNull())
        assertNull(svc.ingestFailedAt[source.id])
        assertEquals("nothing downloaded", 0, app.http.calls.size)
        assertTrue("asked again by itself", svc.needsIngest(source, nowSec()))

        // One group loaded: a partial guide.
        assertTrue(app.cache.writeLazyItems(source.id, Kind.LIVE, 0, news))
        val first = svc.ingestNow(source.id).getOrNull()!!
        assertEquals("only the loaded group's channel", 1, first.channels)
        val idx = svc.readIndex(source.id)!!
        assertTrue(idx.partial)
        assertEquals(1, idx.live)

        // A channel of a group loaded later falls back to the provider's listing.
        assertTrue(app.cache.writeLazyItems(source.id, Kind.LIVE, 1, sport))
        val data = svc.rangeAt(source.id, news + sport, now - 3600, now + 7200, true, 12, now).getOrNull()!!
        assertEquals("c2 and c9 asked the provider, c1 read from the guide", 2, fake.calls)
        assertEquals("On c2", data["c2"]!![0].title)
        assertEquals("On c9", data["c9"]!![0].title)
        assertTrue("c1 from the stored guide", data.containsKey("c1"))

        // Downloaded again once more channels are loaded, but not within the hour.
        val at = idx.at
        assertFalse("fresh within the hour", svc.needsIngest(source, at + 600))
        assertTrue("more channels loaded", svc.needsIngest(source, at + Epg.PARTIAL_MAX_AGE))
        // The indexer marks live indexed once the groups the Categories setting shows are loaded;
        // the Arabic group isn't, so the guide stays partial.
        app.cache.updateMeta(source.id) { it.copy(liveIndexed = true) }
        // (The clock can't move here: forced stands in for the hour gone by.)
        val second = svc.ingestNow(source.id, force = true).getOrNull()!!
        assertFalse(second.fresh)
        assertEquals("both guide channels now", 2, second.channels)
        assertEquals(3, svc.readIndex(source.id)!!.live)
        assertTrue("a group is still unloaded", svc.readIndex(source.id)!!.partial)
        assertFalse("nothing new loaded", svc.needsIngest(source, nowSec() + Epg.PARTIAL_MAX_AGE))
        assertTrue(app.cache.writeLazyItems(source.id, Kind.LIVE, 2, emptyList()))
        assertTrue("the catalog is complete", svc.needsIngest(source, nowSec() + Epg.PARTIAL_MAX_AGE))
        svc.ingestNow(source.id, force = true)
        val full = svc.readIndex(source.id)!!
        assertFalse(full.partial)
        assertFalse("a complete guide waits while nothing new is loaded", svc.needsIngest(source, nowSec() + Epg.PARTIAL_MAX_AGE))
        // A group loaded again with more channels (say after a sync) catches up after the hour.
        assertTrue(app.cache.writeLazyItems(source.id, Kind.LIVE, 2, listOf(Channel(id = "c3", name = "Al Jazeera"))))
        assertFalse("not within the hour", svc.needsIngest(source, nowSec() + 600))
        assertTrue("more channels loaded", svc.needsIngest(source, nowSec() + Epg.PARTIAL_MAX_AGE))

        // A complete guide doesn't ask the provider for a channel it lacks.
        val calls = fake.calls
        val nine = svc.rangeAt(source.id, listOf(Channel(id = "c10", name = "Ten")), now, now + 3600, true, 12, now).getOrNull()!!
        assertEquals(emptyList<Programme>(), nine["c10"])
        assertEquals(calls, fake.calls)
    }

    /** Within 30 minutes of a failure an unforced ingest answers it without downloading. */
    @Test fun failureIsRemembered() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "dead", type = "m3u", epgUrl = "http://guide.test/dead.xml")
        app.store.saveSource(source)
        writeCatalog(app, source.id)
        app.http.fail("dead.xml")
        assertEquals(ErrorCode.NETWORK, svc.ingestNow(source.id).errOrNull()?.code)
        assertEquals(1, app.http.calls.size)
        val shown = svc.progress.value
        assertEquals("error", shown?.stage)

        val again = svc.ingestNow(source.id).errOrNull()
        assertEquals("the same error", ErrorCode.NETWORK, again?.code)
        assertEquals("no new download", 1, app.http.calls.size)
        assertTrue("no new progress", shown === svc.progress.value)

        assertEquals(ErrorCode.NETWORK, svc.ingestNow(source.id, force = true).errOrNull()?.code)
        assertEquals("forced downloads", 2, app.http.calls.size)

        svc.ingestFailedAt[source.id] = nowSec() - Epg.RETRY_AFTER - 1
        svc.ingestNow(source.id)
        assertEquals("an old failure downloads again", 3, app.http.calls.size)

        // A changed address isn't held back by the old one's failure.
        val moved = source.copy(epgUrl = "http://guide.test/new.xml")
        app.store.saveSource(moved)
        app.http.on("new.xml", body = guideXml(nowSec()))
        assertTrue(svc.maybeIngest(moved, nowSec()))
        assertEquals(2, svc.ingestNow(source.id).getOrNull()!!.channels)
    }

    /** Refresh pressed during a download joins it; one pressed while queued makes it download. */
    @Test fun forcedJoins() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "busy", type = "m3u", epgUrl = "http://guide.test/busy.xml")
        app.store.saveSource(source)
        writeCatalog(app, source.id)
        val xml = guideXml(nowSec())
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        app.http.on("busy.xml") {
            started.countDown()
            release.await(10, TimeUnit.SECONDS)
            HttpResult(200, xml, null)
        }
        val first = async(Dispatchers.IO) { svc.ingestNow(source.id) }
        assertTrue(started.await(10, TimeUnit.SECONDS))
        val presses = (1..3).map { async(Dispatchers.IO) { svc.ingestNow(source.id, force = true) } }
        delay(100)
        release.countDown()
        assertEquals(2, first.await().getOrNull()!!.channels)
        presses.forEach { assertEquals(2, it.await().getOrNull()!!.channels) }
        assertEquals("one download however often Refresh was pressed", 1, app.http.calls.size)

        // Fresh now. Queued behind another source's download, an unforced ask that a Refresh
        // joins still downloads.
        val other = Source(id = "other", type = "m3u", epgUrl = "http://guide.test/other.xml")
        app.store.saveSource(other)
        writeCatalog(app, other.id)
        val otherStarted = CountDownLatch(1)
        val otherRelease = CountDownLatch(1)
        app.http.on("other.xml") {
            otherStarted.countDown()
            otherRelease.await(10, TimeUnit.SECONDS)
            HttpResult(200, xml, null)
        }
        val blocker = async(Dispatchers.IO) { svc.ingestNow(other.id) }
        assertTrue(otherStarted.await(10, TimeUnit.SECONDS))
        val plain = async(Dispatchers.IO) { svc.ingestNow(source.id) }
        delay(100)
        val forced = async(Dispatchers.IO) { svc.ingestNow(source.id, force = true) }
        delay(100)
        otherRelease.countDown()
        blocker.await()
        assertFalse("downloaded, not fresh", forced.await().getOrNull()!!.fresh)
        assertFalse(plain.await().getOrNull()!!.fresh)
        assertEquals(2, app.http.calls.count { it.url.contains("busy.xml") })
    }

    /** reset stops the download in flight and the queued ones, writes nothing and forgets everything. */
    @Test fun resetStopsIngests() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val a = Source(id = "ra", type = "m3u", epgUrl = "http://guide.test/ra.xml")
        val b = Source(id = "rb", type = "m3u", epgUrl = "http://guide.test/rb.xml")
        app.store.saveSource(a)
        app.store.saveSource(b)
        writeCatalog(app, a.id)
        writeCatalog(app, b.id)
        val xml = guideXml(nowSec())
        app.http.on("rb.xml", body = xml)
        val started = CountDownLatch(1)
        app.http.on("ra.xml") {
            started.countDown()
            // Like a socket read, it ends when the request is aborted (here: the thread interrupted).
            CountDownLatch(1).await(20, TimeUnit.SECONDS)
            HttpResult(200, xml, null)
        }
        svc.ingestFailedAt["elsewhere"] = nowSec()
        val running = async(Dispatchers.IO) { svc.ingestNow(a.id) }
        assertTrue(started.await(10, TimeUnit.SECONDS))
        val queued = async(Dispatchers.IO) { svc.ingestNow(b.id) }
        delay(100)

        val t0 = System.currentTimeMillis()
        svc.reset()
        assertTrue("returns once the download stopped", System.currentTimeMillis() - t0 < 10_000)
        assertEquals(ErrorCode.CANCELLED, running.await().errOrNull()?.code)
        assertEquals(ErrorCode.CANCELLED, queued.await().errOrNull()?.code)
        assertEquals("the queued one never downloaded", 0, app.http.calls.count { it.url.contains("rb.xml") })
        assertNull("nothing stored", svc.readIndex(a.id))
        assertNull(svc.readIndex(b.id))
        assertTrue("no failure remembered", svc.ingestFailedAt.isEmpty())
        assertNull("progress inactive", svc.progress.value)
        assertTrue("no partial generation left", app.cache.epgDir(a.id).listFiles()!!.none { it.isDirectory })

        // Afterwards guides download as before.
        assertEquals(2, svc.ingestNow(b.id).getOrNull()!!.channels)
    }

    /** A source with XMLTV and no guide yet starts one ingest, not two, and none right after a failure. */
    @Test fun ingestStartsByItself() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        val source = Source(id = "m3utest", type = "m3u", epgUrl = "http://guide.example/x.xml")
        app.store.saveSource(source)
        writeCatalog(app, source.id)
        val now = nowSec()
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        app.http.on("x.xml") {
            started.countDown()
            release.await(10, TimeUnit.SECONDS)
            HttpResult(0, "", httpErrorFor(0))
        }
        assertTrue("ingest started", svc.maybeIngest(source, now))
        assertTrue(started.await(10, TimeUnit.SECONDS))
        assertFalse("started once", svc.maybeIngest(source, now))
        release.countDown()
        assertEquals(ErrorCode.NETWORK, svc.ingestNow(source.id).errOrNull()?.code)
        assertFalse("no retry right after a failure", svc.maybeIngest(source, nowSec()))
        svc.ingestFailedAt[source.id] = nowSec() - 3600
        assertTrue("retry later", svc.maybeIngest(source, nowSec()))
        svc.ingestNow(source.id)

        // A range asks for the missing guide by itself.
        svc.ingestFailedAt.remove(source.id)
        svc.autoIngest = true
        val before = app.http.calls.size
        assertTrue(svc.range(source.id, emptyList(), now, now + 60).isOk)
        svc.ingestNow(source.id)
        assertTrue(app.http.calls.size > before)

        // The Xtream xmltv.php switch comes from settings.
        val x = Source(id = "xt", type = "xtream", server = "http://tv.example", username = "u")
        assertFalse("xmltv off by default", svc.hasXmltv(x))
        app.store.setSetting("xtreamXmltv", true)
        assertTrue("xmltv on from settings", svc.hasXmltv(x))
    }

    private class FakeListings(val now: Long) : UnsupportedProvider() {
        var calls = 0
        var fail = false

        override fun shortEpg(source: Source, channel: Channel, env: ProviderEnv): Outcome<List<Programme>> {
            calls++
            if (fail) return err(ErrorCode.NETWORK, "down")
            return Outcome.Ok(
                listOf(
                    Programme(now + 1800, now + 3600, "Later ${channel.id}"),
                    Programme(now - 1800, now + 1800, "On ${channel.id}"),
                ),
            )
        }
    }

    @Test fun listings() = runBlocking {
        val now = 1704106800L
        val fake = FakeListings(now)
        val app = TestApp(ProviderRegistry(mapOf("xtream" to fake, "demo" to DemoProvider)))
        val svc = service(app)
        app.store.saveSource(Source(id = "epglist", type = "xtream"))
        val channels = listOf(Channel(id = "1", name = "One"), Channel(id = "2", name = "Two"), Channel(id = "3", name = "Three"))
        suspend fun range(list: List<Channel>, from: Long, to: Long, at: Long, fetch: Boolean = true, max: Int = 12) =
            svc.rangeAt("epglist", list, from, to, fetch, max, at).getOrNull()!!

        var data = range(channels, now - 3600, now + 7200, now, fetch = false)
        assertEquals("cached only: nothing yet", 0, data.size)
        assertEquals("cached only: no fetch", 0, fake.calls)

        data = range(channels, now - 3600, now + 7200, now, max = 2)
        assertEquals("fetchMax fetches", 2, fake.calls)
        assertEquals(2, data.size)
        assertEquals("listing sorted", "On 1", data["1"]!![0].title)
        assertNull("third left out", data["3"])

        data = range(channels, now - 3600, now + 7200, now)
        assertEquals("cache answers the first two", 3, fake.calls)
        assertEquals(3, data.size)

        range(channels, now - 3600, now + 7200, now + 600)
        assertEquals("cached within 6 hours", 3, fake.calls)
        range(listOf(channels[0]), now, now + 7200, now + 3700)
        assertEquals("refetched once the listing ran out", 4, fake.calls)

        val nn = svc.nowNextAt("epglist", listOf(channels[1]), true, 12, now).getOrNull()!!["2"]!!
        assertEquals("On 2", nn.now!!.title)
        assertEquals("Later 2", nn.next!!.title)

        val mixed = listOf(Channel(id = "4"), Channel(id = "5"), Channel(id = "6", epgId = "six"))
        assertEquals("one with a guide id is fetched first", setOf("6"), range(mixed, now, now + 7200, now, max = 1).keys)
        assertEquals("the others after it", setOf("4", "5", "6"), range(mixed, now, now + 7200, now).keys)

        fake.fail = true
        val nine = listOf(Channel(id = "9", name = "Nine"))
        assertEquals("failed fetch reads as no guide", emptyList<Programme>(), range(nine, now, now + 3600, now)["9"])
        val calls = fake.calls
        range(nine, now, now + 3600, now)
        assertEquals("failure not cached", calls + 1, fake.calls)

        app.store.saveSource(Source(id = "m3ulist", type = "m3u"))
        val m3u = svc.rangeAt("m3ulist", channels, now, now + 3600, true, 12, now).getOrNull()!!
        assertEquals("m3u without xmltv has no listings", 3, m3u.size)
        assertTrue(m3u.values.all { it.isEmpty() })
        assertEquals("m3u never fetches", calls + 1, fake.calls)
    }

    @Test fun demoSource() = runBlocking {
        val app = TestApp()
        val svc = service(app)
        assertTrue(app.catalog.sync("demo").isOk)
        val channels = app.catalog.channels("demo", 0).getOrNull()!!
        val now = nowSec()

        // The demo provider lists four half hours from the one on now.
        val data = svc.range("demo", channels, now - 3600, now + 3600).getOrNull()!!
        assertTrue("demo listing", data["d-l-1"]!!.size >= 2)
        assertEquals("cached as the provider gave it", 4, svc.cachedListing("demo", "d-l-1", now)!!.size)

        val nn = svc.nowNext("demo", listOf(channels[0])).getOrNull()!!["d-l-1"]!!
        assertTrue(nn.now!!.start <= now && nn.now!!.stop > now)
        assertEquals(nn.now!!.stop, nn.next!!.start)

        assertEquals("unknown source", ErrorCode.NOT_FOUND, svc.range("nope", channels, 0, 1).errOrNull()?.code)
        assertEquals("demo has no xmltv to ingest", IngestResult(skipped = true), svc.ingestNow("demo", force = true).getOrNull())
        assertNull(svc.progress.value)

        // With fetch off a channel without a cached listing is left out.
        File(app.cache.epgDir("demo"), "p-d-l-2.json").delete()
        val cached = svc.range("demo", listOf(channels[0], channels[1]), now, now + 3600, fetch = false).getOrNull()!!
        assertTrue("cached channel present", cached.containsKey("d-l-1"))
        assertFalse("missing channel left out", cached.containsKey("d-l-2"))
        assertTrue("cached nowNext answered", svc.nowNext("demo", listOf(channels[0]), fetch = false).getOrNull()!!.containsKey("d-l-1"))
    }
}
