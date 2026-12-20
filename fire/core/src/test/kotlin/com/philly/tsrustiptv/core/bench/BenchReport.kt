// The benchmark's readable table: every run of a results JSON side by side (see BenchRunner.kt).
package com.philly.tsrustiptv.core.bench

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import java.io.File

internal object BenchReport {
    const val ABOUT = "Speed of the Fire TV app's core (fire/core) on a generated library, measured by `gradlew :core:bench`. " +
        "The numbers come from HotSpot on a PC, which is many times faster than a Fire TV Stick: use them as " +
        "before/after ratios of the same operation, not as what a viewer waits."

    private fun JsonObject.text(key: String): String = (this[key] as? JsonPrimitive)?.content ?: ""

    private fun JsonElement?.obj(): JsonObject = this as? JsonObject ?: JsonObject(emptyMap())

    private fun cell(s: String): String = s.replace("|", "\\|").replace("\n", " ")

    fun markdown(root: JsonObject, out: File, md: File): String {
        val runs = (root["runs"]?.jsonArray ?: emptyList()).map { it.jsonObject }
        val sb = StringBuilder()
        sb.append("# Fire TV core benchmark\n\n").append(ABOUT).append("\n\n")
        sb.append("Each operation is called as its screen calls it. `median`, `min` and `max` are over the measured runs after the ")
            .append("warm-up calls, pooled over the passes; `alloc` is the memory allocated by all threads during one run (the ")
            .append("median), which is what the garbage collector of a small device heap has to clear. The JSON also holds each ")
            .append("operation's very first call in the JVM (`firstMs`: classes not loaded, nothing compiled) and the collector's ")
            .append("time per run (`gcMs`). On a PC that does other work, compare `min` as well as `median`: noise only adds time.\n\n")

        sb.append("## Runs\n\n| Run | Heap | JVM arguments | JVM | Passes | Date |\n| --- | --- | --- | --- | ---: | --- |\n")
        for (r in runs) {
            val args = (r["jvmArgs"]?.jsonArray ?: emptyList()).joinToString(" ") { (it as JsonPrimitive).content }
            sb.append("| ").append(r.text("label")).append(" | ").append(r.text("maxHeapMb")).append(" MB | `").append(args).append("` | ")
                .append(cell(r.text("jvm"))).append(", ").append(r.text("cpus")).append(" CPUs | ").append(r.text("passes")).append(" | ").append(r.text("date"))
                .append(if (r.text("quick") == "true") " (quick)" else "").append(" |\n")
        }

        // Operations in the order of the first run that has each.
        val names = LinkedHashMap<String, JsonObject>()
        val byRun = runs.map { r -> (r["operations"]?.jsonArray ?: emptyList()).map { it.jsonObject }.associateBy { it.text("name") } }
        for (ops in byRun) for ((name, op) in ops) names.putIfAbsent(name, op)

        sb.append("\n## Results (milliseconds)\n\n| Operation |")
        for (r in runs) sb.append(" ").append(r.text("label")).append(" median | min | max | alloc MB |")
        sb.append(" Runs | Result of the first call |\n| --- |")
        for (r in runs) sb.append(" ---: | ---: | ---: | ---: |")
        sb.append(" ---: | --- |\n")
        for ((name, first) in names) {
            sb.append("| `").append(name).append("` |")
            for (ops in byRun) {
                val op = ops[name]
                when {
                    op == null -> sb.append(" - | - | - | - |")
                    op.text("medianMs").isEmpty() -> sb.append(" FAILED | - | - | - |")
                    else -> sb.append(" ").append(op.text("medianMs")).append(if (op.text("failed").isEmpty()) "" else " (then failed)").append(" | ")
                        .append(op.text("minMs")).append(" | ").append(op.text("maxMs")).append(" | ").append(op.text("allocMb")).append(" |")
                }
            }
            sb.append(" ").append(byRun.mapNotNull { it[name]?.text("runs") }.distinct().joinToString(" / ")).append(" | ")
                .append(cell(first.text("result"))).append(" |\n")
        }

        val failures = ArrayList<String>()
        for ((i, r) in runs.withIndex()) {
            if (r.text("stoppedEarly").isNotEmpty()) failures += "- run `${r.text("label")}` stopped early: ${r.text("stoppedEarly")}"
            for ((name, op) in byRun[i]) if (op.text("failed").isNotEmpty()) failures += "- `$name` in run `${r.text("label")}`: ${op.text("failed")}"
        }
        if (failures.isNotEmpty()) sb.append("\n## Could not run\n\n").append(failures.joinToString("\n")).append("\n")

        sb.append("\n## What each operation stands for\n\n| Operation | On screen | Notes |\n| --- | --- | --- |\n")
        for ((name, op) in names) {
            sb.append("| `").append(name).append("` | ").append(cell(op.text("screen"))).append(" | ").append(cell(op.text("notes"))).append(" |\n")
        }

        val lib = runs.lastOrNull()?.get("library").obj()
        if (lib.isNotEmpty()) {
            sb.append("\n## Library\n\nGenerated by `BenchLibrary.kt`, version ").append(lib.text("version")).append(", seed ").append(lib.text("seed"))
                .append(": the same library on every run. Titles, channels and addresses are invented.\n\n")
            sb.append("| Source | Kind | Items | Groups | Groups shown (Categories: English) | Groups naming a service | Items in those | Largest group |\n")
            sb.append("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |\n")
            for (s in lib["sources"]?.jsonArray ?: emptyList()) {
                val src = s.jsonObject
                for (kind in listOf("live", "movie", "series")) {
                    val k = src[kind].obj()
                    sb.append("| ").append(src.text("id")).append(" (").append(src.text("type")).append(") | ").append(kind).append(" | ")
                        .append(k.text("items")).append(" | ").append(k.text("groups")).append(" | ").append(k.text("groupsShownInEnglish")).append(" | ")
                        .append(k.text("serviceGroups")).append(" | ").append(k.text("itemsInServiceGroups")).append(" | ").append(k.text("largestGroup")).append(" |\n")
                }
            }
            val totals = lib["totals"].obj()
            sb.append("| all | live | ").append(totals.text("live")).append(" | ").append(totals.text("liveGroups")).append(" | | | | |\n")
            sb.append("| all | movie | ").append(totals.text("movie")).append(" | ").append(totals.text("movieGroups")).append(" | | | | |\n")
            sb.append("| all | series | ").append(totals.text("series")).append(" | ").append(totals.text("seriesGroups")).append(" | | | | |\n\n")
            sb.append("- `bx1` is an Xtream account as the app holds it once the background index is through (on-demand groups, every one fetched); ")
                .append("`bm2` is a playlist read by the app's own importer. About a tenth of the account's titles repeat another of its titles, ")
                .append("and close to half of the playlist's titles are ones the account lists too.\n")
            sb.append("- search.txt: ").append((lib["sources"]?.jsonArray ?: emptyList()).joinToString(", ") { "${it.jsonObject.text("id")} ${it.jsonObject.text("searchLines")} lines (${it.jsonObject.text("searchMb")} MB)" }).append(".\n")
            sb.append("- The user's lists: ").append(lib["store"].obj().entries.joinToString(", ") { "${it.key} ${(it.value as JsonPrimitive).content}" }).append(".\n")
            val guide = lib["guide"].obj()
            sb.append("- Guide: an XMLTV file of ").append(guide.text("channels")).append(" channels and ").append(guide.text("programmes")).append(" programmes over ")
                .append(guide.text("hours")).append(" hours, written for the hour of the run.\n")
            sb.append("- Files: the catalog cache is ").append(lib.text("cacheMb")).append(" MB; the answers served to the sync benchmarks: ")
                .append(lib["answerFilesMb"].obj().entries.joinToString(", ") { "${it.key} ${(it.value as JsonPrimitive).content} MB" }).append(".\n")
        }

        val outPath = out.absolutePath.replace('\\', '/')
        val mdPath = md.absolutePath.replace('\\', '/')
        // As this run was started: the folder Gradle ran in, the JDK and the Android SDK it was given.
        val here = File("").absoluteFile
        val fire = (if (here.name == "core") here.parentFile else here).path.replace('\\', '/')
        val env = "JAVA_HOME=\"" + System.getProperty("java.home").replace('\\', '/') + "\" " +
            (System.getenv("ANDROID_HOME")?.let { "ANDROID_HOME=\"" + it.replace('\\', '/') + "\" " } ?: "")
        sb.append("\n## Run it again\n\nIn a POSIX shell (Git Bash on Windows), with a JDK 17 or newer:\n\n```\ncd \"").append(fire).append("\"\n")
            .append(env).append("./gradlew :core:bench -PbenchOut=\"").append(outPath).append("\" -PbenchMd=\"").append(mdPath).append("\" --console=plain\n")
            .append(env).append("./gradlew :core:benchSmallHeap -PbenchOut=\"").append(outPath).append("\" -PbenchMd=\"").append(mdPath).append("\" --console=plain\n```\n\n")
            .append("`:core:bench` is the run `default` (512 MB heap); `:core:benchSmallHeap` is the run `heap96` (`-Xmx96m -XX:-CompactStrings`, ")
            .append("a device-sized heap with two-byte strings). Each replaces its own entry in the JSON and writes this table again. For a ")
            .append("before/after comparison point `-PbenchOut` at a new file. `-PbenchOnly=search,home` runs only the operations whose names ")
            .append("start so; `-PbenchPasses=1` goes through the operations once instead of three times; `-PbenchQuick=true` makes ")
            .append("two runs of each; `-PbenchDir` names where the generated library is kept ")
            .append("(default `core/build/bench`, about 400 MB, reused while its version and sizes match); `-PbenchRender=true` only ")
            .append("writes this table again from the JSON.\n")
        return sb.toString()
    }
}
