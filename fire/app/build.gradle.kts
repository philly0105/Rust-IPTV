plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "com.philly.tsrustiptv.tv"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }

    defaultConfig {
        applicationId = "com.philly.tsrustiptv.tv"
        // -PidSuffix=.live installs a second copy beside the real one (parallel work on one emulator).
        applicationIdSuffix = providers.gradleProperty("idSuffix").orNull
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release {
            // R8 shrinks and optimises the app, :core and every library into one dex file, and
            // drops the resources nothing reaches. The rules and what they cost: proguard-rules.pro.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // A sideloaded private app: the debug key keeps updates installable over each other.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures { compose = true }
}

composeCompiler {
    // The models of :core, which the Compose compiler does not see into: the ones it may compare by
    // value, so a reload that brings equal ones composes nothing again.
    stabilityConfigurationFiles.add(layout.projectDirectory.file("compose-stability.conf"))
}

// StabilityListTest reads the list: a change to it runs the tests again.
tasks.withType<Test>().configureEach { inputs.file("compose-stability.conf") }

dependencies {
    implementation(project(":core"))
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.foundation)
    implementation(libs.compose.animation)
    implementation(libs.tv.material)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    // Compose brings this in already. Named because the app relies on it: it writes the baseline
    // profile (src/main/baseline-prof.txt) where the system's compiler reads it.
    implementation(libs.profileinstaller)
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.exoplayer.hls)
    implementation(libs.media3.exoplayer.dash)
    implementation(libs.media3.datasource.okhttp)
    implementation(libs.media3.ui)
    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)
    implementation(libs.coroutines.android)
    implementation(libs.zxing.core)
    testImplementation(libs.junit)
}
