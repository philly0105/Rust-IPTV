// Pure Kotlin: providers, parsers, the catalog worker, storage and every rule the screens share.
// Nothing here may import android.*, so all of it is tested on the JVM (`gradlew :core:test`).
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    api(libs.serialization.json)
    api(libs.coroutines.core)
    api(libs.okhttp)
    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
}

tasks.test {
    // The Roku channel's fixtures are the shared provider samples.
    systemProperty("fixtures", rootProject.file("../roku/tests/fixtures").absolutePath)
    // The heap test needs a JVM of its own size: heapTest below runs it.
    filter { excludeTestsMatching("*StreamingIndexHeapTest") }
}

// The Streaming index must build a large library on a Fire TV Stick, whose app heap is small. This
// runs that build in a heap a fraction of a Stick's, so a change that holds a whole source in
// memory fails here instead of on a TV. Fire OS 6 (Android 7.1) stores every string with two bytes
// per character, so the JVM's one-byte Latin-1 strings are turned off: the heap holds what a Stick's
// would.
val heapTest by tasks.registering(Test::class) {
    description = "The Streaming index build of a 200,000-title catalog, from four sources and from one, in a fixed 48 MB heap."
    group = "verification"
    testClassesDirs = sourceSets.test.get().output.classesDirs
    classpath = sourceSets.test.get().runtimeClasspath
    maxHeapSize = "48m"
    jvmArgs("-XX:-CompactStrings")
    systemProperty("fixtures", rootProject.file("../roku/tests/fixtures").absolutePath)
    filter { includeTestsMatching("*StreamingIndexHeapTest") }
}

tasks.named("check") { dependsOn(heapTest) }

// The speed benchmark of the core's hot paths on a large generated library
// (src/test/.../bench/BenchRunner.kt lists what it measures and its options). Not a test:
// `:core:test` only checks the library and one quick pass over a small one.
//   gradlew :core:bench -PbenchOut=C:/path/results.json -PbenchMd=C:/path/results.md
//   gradlew :core:benchSmallHeap ...    the same in a device-sized heap, as the run "heap96"
// Also -PbenchOnly=search,home  -PbenchPasses=1  -PbenchQuick=true  -PbenchRender=true
// -PbenchScale=small  -PbenchDir  -PbenchLabel  -PbenchHeap  -PbenchJvmArgs="-XX:+UseSerialGC ...".
// Paths are absolute, or relative to this folder.
fun benchTask(name: String, label: String, heap: String, args: List<String>) = tasks.register<JavaExec>(name) {
    description = "Times the core's hot paths on a generated library of about 170,000 items (run \"$label\", $heap heap)."
    group = "verification"
    classpath = sourceSets.test.get().runtimeClasspath
    mainClass.set("com.philly.tsrustiptv.core.bench.BenchRunner")
    maxHeapSize = (findProperty("benchHeap") as String?) ?: heap
    jvmArgs(args)
    (findProperty("benchJvmArgs") as String?)?.let { more -> jvmArgs(more.split(' ').filter { it.isNotEmpty() }) }
    systemProperty("bench.label", (findProperty("benchLabel") as String?) ?: label)
    systemProperty("bench.dir", (findProperty("benchDir") as String?) ?: layout.buildDirectory.dir("bench").get().asFile.absolutePath)
    for (key in listOf("Out", "Md", "Scale", "Only", "Quick", "Passes", "Render")) {
        (findProperty("bench$key") as String?)?.let { systemProperty("bench." + key.lowercase(), it) }
    }
}

benchTask("bench", "default", "512m", emptyList())
benchTask("benchSmallHeap", "heap96", "96m", listOf("-XX:-CompactStrings"))
