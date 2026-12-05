// The Fire TV / Android TV app for Tsrust IPTV: a full-screen WebView on the server's /tv page,
// with a native Media3 player. README.md here explains building and installing it.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "tsrust-iptv-tv"
include(":app")
