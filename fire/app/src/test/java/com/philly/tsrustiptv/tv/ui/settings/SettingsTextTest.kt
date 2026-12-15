package com.philly.tsrustiptv.tv.ui.settings

import com.philly.tsrustiptv.core.settingsResourceName
import com.philly.tsrustiptv.tv.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsTextTest {
    /** Every key points at the string resource its name gives, and every settings string has a key. */
    @Test fun everyKeyHasItsResource() {
        val fields = R.string::class.java.fields.associate { it.name to it.getInt(null) }
        for ((key, id) in settingsTextIds) {
            assertEquals(key, fields[settingsResourceName(key)], id)
        }
        val used = settingsTextIds.values.toSet()
        for ((name, id) in fields) {
            if (name.startsWith("settings_")) assertTrue("$name has no key", id in used)
        }
    }
}
