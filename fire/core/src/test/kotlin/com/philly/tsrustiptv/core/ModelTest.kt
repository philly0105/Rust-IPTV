package com.philly.tsrustiptv.core

import org.junit.Assert.assertEquals
import org.junit.Test

class ModelTest {
    @Test fun refJoinsItsParts() = assertEquals("s|live|7", ref("s", "live", "7"))
}
