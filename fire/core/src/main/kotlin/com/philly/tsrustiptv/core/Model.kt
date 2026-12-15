package com.philly.tsrustiptv.core

/** "sourceId|kind|id"; kind is live, movie, series or episode. */
fun ref(sourceId: String, kind: String, id: String): String = "$sourceId|$kind|$id"
