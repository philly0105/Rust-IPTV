// The one ExoPlayer of the app (docs/design.md, Playback) and the surface it draws on. Live TV's
// preview and the full-screen player both use `App.get().player`, so only one stream ever plays:
// starting one replaces the other. Use it on the main thread only.
//
//     val engine = App.get().player
//     engine.play(address, startMs = 0)       // an Outcome.Ok of Catalog.streamUrl
//     VideoSurface(engine, Modifier.fillMaxSize())
//     engine.player.addListener(...)          // state, errors, tracks: the ExoPlayer itself
//     engine.stop()                           // releases the stream (before asking the relay)
package com.philly.tsrustiptv.tv.player

import android.content.Context
import android.view.SurfaceView
import androidx.annotation.OptIn
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import com.philly.tsrustiptv.core.StreamAddress
import com.philly.tsrustiptv.core.urlExtension
import okhttp3.OkHttpClient

/** How ExoPlayer is told to read an address. */
enum class StreamType { HLS, DASH, PROGRESSIVE }

class PlayerEngine(private val context: Context, private val okHttp: OkHttpClient) {
    private var created: ExoPlayer? = null

    /** The ExoPlayer, built on first use. Add listeners to it; don't release it. */
    val player: ExoPlayer
        get() = created ?: ExoPlayer.Builder(context).build().also { created = it }

    /**
     * Plays an address, replacing whatever played before. Provider headers (User-Agent, Referer,
     * Origin) go on every request of the stream. `startMs` is where a movie or episode resumes.
     * `type` is read from the address; pass the other one to retry a stream that failed to open.
     */
    @OptIn(UnstableApi::class)
    fun play(address: StreamAddress, startMs: Long = 0, type: StreamType = typeOf(address)) {
        val http = OkHttpDataSource.Factory(okHttp)
        val headers = address.headers
        headers?.userAgent?.takeIf { it.isNotEmpty() }?.let { http.setUserAgent(it) }
        val extra = buildMap {
            headers?.referrer?.takeIf { it.isNotEmpty() }?.let { put("Referer", it) }
            headers?.origin?.takeIf { it.isNotEmpty() }?.let { put("Origin", it) }
        }
        if (extra.isNotEmpty()) http.setDefaultRequestProperties(extra)
        val item = MediaItem.Builder().setUri(address.url)
        when (type) {
            StreamType.HLS -> item.setMimeType(MimeTypes.APPLICATION_M3U8)
            StreamType.DASH -> item.setMimeType(MimeTypes.APPLICATION_MPD)
            StreamType.PROGRESSIVE -> {}
        }
        val source = DefaultMediaSourceFactory(DefaultDataSource.Factory(context, http)).createMediaSource(item.build())
        val p = player
        if (startMs > 0) p.setMediaSource(source, startMs) else p.setMediaSource(source)
        p.playWhenReady = true
        p.prepare()
    }

    /** Stops and drops the stream, closing its connection. */
    fun stop() {
        created?.let {
            it.stop()
            it.clearMediaItems()
        }
    }

    /** Frees the decoders (the activity calls this when it is destroyed). */
    fun release() {
        created?.release()
        created = null
    }

    companion object {
        /**
         * The type an address is played as: .m3u8 is HLS, .mpd is DASH, .ts and the file
         * containers are progressive (ExoPlayer reads MPEG-TS, MP4 and MKV by their content). An
         * address whose extension tells nothing follows `format`: "dash", "hls" (the Roku
         * channel's guess for such addresses), else progressive.
         */
        fun typeOf(address: StreamAddress): StreamType = when (urlExtension(address.url)) {
            "m3u8", "m3u" -> StreamType.HLS
            "mpd" -> StreamType.DASH
            "ts", "mts", "m2ts", "mp4", "m4v", "mov", "mkv", "webm", "mp3", "aac", "flv", "avi" -> StreamType.PROGRESSIVE
            else -> when (address.format) {
                "dash" -> StreamType.DASH
                "hls" -> StreamType.HLS
                else -> StreamType.PROGRESSIVE
            }
        }
    }
}

/**
 * The picture of `engine`, letterboxed inside `modifier`'s bounds at the video's own aspect ratio.
 * Only one VideoSurface should be on screen at a time.
 */
@Composable
fun VideoSurface(engine: PlayerEngine, modifier: Modifier = Modifier) {
    val player = engine.player
    var ratio by remember { mutableStateOf(aspectOf(player.videoSize)) }
    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onVideoSizeChanged(videoSize: VideoSize) {
                ratio = aspectOf(videoSize)
            }
        }
        player.addListener(listener)
        onDispose { player.removeListener(listener) }
    }
    Box(modifier, contentAlignment = Alignment.Center) {
        AndroidView(
            factory = { SurfaceView(it).also { view -> player.setVideoSurfaceView(view) } },
            modifier = Modifier.fillMaxSize().aspectRatio(ratio, matchHeightConstraintsFirst = true),
            onRelease = { view -> player.clearVideoSurfaceView(view) },
        )
    }
}

private fun aspectOf(size: VideoSize): Float =
    if (size.width > 0 && size.height > 0) size.width * size.pixelWidthHeightRatio / size.height else 16f / 9f
