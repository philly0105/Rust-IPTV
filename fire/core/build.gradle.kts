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
}
