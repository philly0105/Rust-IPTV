// The one ExoPlayer of the app (docs/design.md, Playback) and the surface it draws on. Live TV's
// preview and the full-screen player both use `App.get().player`, so only one stream ever plays:
// starting one replaces the other. Use it on the main thread only.
//
//     val engine = App.get().player
//     engine.play(address, startMs = 0)       // an Outcome.Ok of Catalog.streamUrl
//     VideoSurface(engine, Modifier.fillMaxSize())
//     engine.player.addListener(...)          // state, errors, tracks: the ExoPlayer itself
//     engine.stop()                           // releases the stream (before asking the relay)
//     engine.awaitClosed()                    // suspends until its connections are really closed
//
// Built for Fire TV: audio passthrough is whatever the platform reports for the TV or receiver
// (nothing forces it), tunneling stays off, the buffer starts a channel quickly and rides out
// short gaps, unplugging the audio output pauses, playback speed is never bent to chase a live
// edge (only the movie player's speed choice changes it), MPEG-TS joined mid-stream is read, and
// a provider's "no" (HTTP 4xx or a connection limit code such as 509) is reported at once instead
// of being asked again.
package com.philly.tsrustiptv.tv.player

import android.content.Context
import android.view.SurfaceView
import androidx.annotation.OptIn
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory
import com.philly.tsrustiptv.core.PlayerFault
import com.philly.tsrustiptv.core.PlayerLogic
import com.philly.tsrustiptv.core.StreamAddress
import com.philly.tsrustiptv.core.urlExtension
import kotlinx.coroutines.delay
import okhttp3.Call
import okhttp3.EventListener
import okhttp3.OkHttpClient
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/** How ExoPlayer is told to read an address. */
enum class StreamType { HLS, DASH, PROGRESSIVE }

/**
 * How the picture fills the screen. FIT keeps the video's own shape with black bars; WIDE (2.39:1),
 * FLAT (1.85:1) and NARROW (4:3) force that shape, for files encoded squashed into 16:9 (the file
 * then says 16:9, so FIT can't know); STRETCH fills the screen; ZOOM fills it at the video's shape
 * and crops what sticks out.
 */
enum class VideoScale(val forced: Float = 0f) {
    FIT, WIDE(2.39f), FLAT(1.85f), NARROW(4f / 3f), STRETCH, ZOOM;

    companion object {
        fun of(name: String): VideoScale = entries.firstOrNull { it.name == name } ?: FIT
    }
}

class PlayerEngine(private val context: Context, private val okHttp: OkHttpClient) {
    private var created: ExoPlayer? = null

    /** Stream connections that are open right now (ExoPlayer closes them on its own threads). */
    private val openConnections = AtomicInteger(0)

    @UnstableApi
    private val connections = object : TransferListener {
        override fun onTransferInitializing(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {}

        override fun onTransferStart(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {
            if (isNetwork) openConnections.incrementAndGet()
        }

        override fun onBytesTransferred(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean, bytesTransferred: Int) {}

        override fun onTransferEnd(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {
            if (isNetwork) openConnections.decrementAndGet()
        }
    }

    /**
     * The stream's HTTP calls that are still running. Stopping ExoPlayer leaves a read that waits
     * for data blocked until the read timeout (20 s), so a stalled stream would keep its provider
     * connection open after it was stopped; cancelling the call closes it at once.
     */
    private val calls: MutableSet<Call> = ConcurrentHashMap.newKeySet()

    private val streamClient: OkHttpClient by lazy {
        okHttp.newBuilder().eventListenerFactory { call ->
            calls.add(call)
            object : EventListener() {
                override fun callEnd(call: Call) {
                    calls.remove(call)
                }

                override fun callFailed(call: Call, ioe: IOException) {
                    calls.remove(call)
                }

                override fun canceled(call: Call) {
                    calls.remove(call)
                }
            }
        }.build()
    }

    private fun cancelCalls() {
        calls.toList().forEach { it.cancel() }
    }

    /** The ExoPlayer, built on first use. Add listeners to it; don't release it. */
    val player: ExoPlayer
        get() = created ?: build().also { created = it }

    @OptIn(UnstableApi::class)
    private fun build(): ExoPlayer {
        val selector = DefaultTrackSelector(context)
        selector.setParameters(selector.buildUponParameters().setTunnelingEnabled(false))
        // 1.5 s of media starts a stream; after a stall 3 s must be there. Up to 50 s or a fifth of
        // the heap (16 to 48 MB) is held, whichever is less: the buffer lives on the Java heap, and
        // ExoPlayer's default size target (about 144 MB) would not fit on this device.
        val load = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 50_000, 1_500, 3_000)
            .setTargetBufferBytes((Runtime.getRuntime().maxMemory() / 5).coerceIn(16L shl 20, 48L shl 20).toInt())
            .setPrioritizeTimeOverSizeThresholds(false)
            .build()
        val audio = AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build()
        return ExoPlayer.Builder(context)
            // A hardware decoder that fails to start falls back to the next one for the format.
            .setRenderersFactory(DefaultRenderersFactory(context).setEnableDecoderFallback(true))
            .setTrackSelector(selector)
            .setLoadControl(load)
            .setAudioAttributes(audio, true)
            .setHandleAudioBecomingNoisy(true)
            .build()
            .also {
                it.addListener(object : Player.Listener {
                    override fun onPlaybackStateChanged(playbackState: Int) {
                        streaming = playbackState != Player.STATE_IDLE
                    }
                })
            }
    }

    /**
     * Plays an address, replacing whatever played before. Provider headers (User-Agent, Referer,
     * Origin) go on every request of the stream. `startMs` is where a movie or episode resumes.
     * `type` is read from the address; pass the other one to retry a stream that failed to open.
     * `speed` is the playback speed (pitch stays natural); every stream starts at the one given, so
     * a caller that names none (Live TV's preview) always plays at normal speed.
     */
    @OptIn(UnstableApi::class)
    fun play(address: StreamAddress, startMs: Long = 0, type: StreamType = typeOf(address), speed: Float = 1f) {
        val http = OkHttpDataSource.Factory(streamClient)
        val headers = address.headers
        headers?.userAgent?.takeIf { it.isNotEmpty() }?.let { http.setUserAgent(it) }
        val extra = buildMap {
            headers?.referrer?.takeIf { it.isNotEmpty() }?.let { put("Referer", it) }
            headers?.origin?.takeIf { it.isNotEmpty() }?.let { put("Origin", it) }
        }
        if (extra.isNotEmpty()) http.setDefaultRequestProperties(extra)
        http.setTransferListener(connections)
        val item = MediaItem.Builder().setUri(address.url)
            // Real speed only: ExoPlayer otherwise plays a live stream a little fast or slow to
            // hold its distance to the live edge.
            .setLiveConfiguration(MediaItem.LiveConfiguration.Builder().setMinPlaybackSpeed(1f).setMaxPlaybackSpeed(1f).build())
        when (type) {
            StreamType.HLS -> item.setMimeType(MimeTypes.APPLICATION_M3U8)
            StreamType.DASH -> item.setMimeType(MimeTypes.APPLICATION_MPD)
            // Said out loud, or ExoPlayer reads an address ending in .m3u8 or .mpd as a manifest
            // whatever the caller asked for.
            StreamType.PROGRESSIVE -> item.setMimeType("application/octet-stream")
        }
        // Live MPEG-TS is joined mid-stream, and broadcast encoders rarely send IDR frames: it
        // must start on any keyframe.
        val extractors = DefaultExtractorsFactory().setTsExtractorFlags(DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES)
        val source = DefaultMediaSourceFactory(DefaultDataSource.Factory(context, http), extractors)
            .setLoadErrorHandlingPolicy(RefusalsFailAtOnce)
            .createMediaSource(item.build())
        val p = player
        // What played before lets go of its connections now, before the new stream asks. (Stopped
        // first, so the cancelled reads aren't taken for errors and asked again.)
        p.stop()
        cancelCalls()
        openConnections.set(0)
        if (startMs > 0) p.setMediaSource(source, startMs) else p.setMediaSource(source)
        p.setPlaybackSpeed(speed)
        p.playWhenReady = true
        p.prepare()
        streaming = true
    }

    /** Stops and drops the stream, closing its connection. */
    fun stop() {
        created?.let {
            it.stop()
            it.clearMediaItems()
        }
        cancelCalls()
        streaming = false
    }

    /**
     * Suspends until the connections of the stream that [stop] dropped are closed (ExoPlayer closes
     * them a moment later, on its loading thread), a second at most. Call it between `stop()` and
     * asking a provider or the relay for the next stream, so the provider never counts two.
     */
    suspend fun awaitClosed() {
        var waited = 0
        while (openConnections.get() > 0 && waited < 1000) {
            delay(10)
            waited += 10
        }
    }

    /** Frees the decoders (the activity calls this when it is destroyed). */
    fun release() {
        created?.release()
        created = null
        streaming = false
    }

    /**
     * True while a stream is loaded (playing, buffering or paused); false once stopped. Set on the
     * main thread, readable from any thread.
     */
    @Volatile
    var streaming = false
        private set

    /**
     * ExoPlayer asks again when a load fails. An HTTP 4xx, or one of the connection limit codes
     * the player knows (509 too), is the provider refusing (wrong account, connection limit, no
     * such stream), and asking again only counts more connections against the account, so those
     * fail at once.
     */
    @UnstableApi
    private object RefusalsFailAtOnce : DefaultLoadErrorHandlingPolicy() {
        override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
            val refused = loadErrorInfo.exception as? HttpDataSource.InvalidResponseCodeException
            if (refused != null &&
                (refused.responseCode in 400..499 || PlayerLogic.isRefusal(PlayerLogic.streamError(refused.responseCode, PlayerFault.OTHER)))
            ) {
                return C.TIME_UNSET
            }
            return super.getRetryDelayMsFor(loadErrorInfo)
        }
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
 * The picture of `engine`, letterboxed inside `modifier`'s bounds at the video's own aspect ratio
 * (or as `scale` says). Only one VideoSurface should be on screen at a time.
 */
@Composable
fun VideoSurface(engine: PlayerEngine, modifier: Modifier = Modifier, scale: VideoScale = VideoScale.FIT) {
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
            modifier = when (scale) {
                VideoScale.FIT -> Modifier.contain(ratio)
                VideoScale.WIDE, VideoScale.FLAT, VideoScale.NARROW -> Modifier.contain(scale.forced)
                VideoScale.STRETCH -> Modifier.fillMaxSize()
                VideoScale.ZOOM -> Modifier.cover(ratio)
            },
            onRelease = { view -> player.clearVideoSurfaceView(view) },
        )
    }
}

private fun aspectOf(size: VideoSize): Float =
    if (size.width > 0 && size.height > 0) size.width * size.pixelWidthHeightRatio / size.height else 16f / 9f

/**
 * The largest size at `ratio` inside the bounds, centred, with black bars where it doesn't fill
 * them. (fillMaxSize().aspectRatio() can't do this: fillMaxSize fixes the size first, so the
 * picture was stretched to the screen whatever its shape.)
 */
private fun Modifier.contain(ratio: Float): Modifier = layout { measurable, constraints ->
    val w = constraints.maxWidth
    val h = constraints.maxHeight
    val wide = w.toFloat() / h < ratio
    val cw = if (wide) w else (h * ratio).toInt()
    val ch = if (wide) (w / ratio).toInt() else h
    val placeable = measurable.measure(Constraints.fixed(cw, ch))
    layout(w, h) { placeable.place((w - cw) / 2, (h - ch) / 2) }
}

/** Fills the bounds at `ratio`, centred; what sticks out lies outside them. */
private fun Modifier.cover(ratio: Float): Modifier = layout { measurable, constraints ->
    val w = constraints.maxWidth
    val h = constraints.maxHeight
    val wide = w.toFloat() / h < ratio
    val cw = if (wide) (h * ratio).toInt() else w
    val ch = if (wide) h else (w / ratio).toInt()
    val placeable = measurable.measure(Constraints.fixed(cw, ch))
    layout(w, h) { placeable.place((w - cw) / 2, (h - ch) / 2) }
}
