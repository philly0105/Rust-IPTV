package com.philly.tsrustiptv.tv

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.TextView
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView

/**
 * The native player over the page: Media3 ExoPlayer, which decodes in hardware and passes Dolby
 * audio through to the TV or receiver. It plays only streams on the app's server (through
 * `/api/proxy`, which applies the source's headers), and reports what happens to [onEvent] with
 * the state names `bridge.ts` expects.
 */
@OptIn(UnstableApi::class)
class PlayerController(
    private val context: Context,
    private val layer: View,
    private val view: PlayerView,
    private val banner: View,
    private val bannerTitle: TextView,
    private val bannerSubtitle: TextView,
    private val onEvent: (state: String, message: String?) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val hideBanner = Runnable { banner.visibility = View.GONE }
    private var player: ExoPlayer? = null
    private var playerAuth: String? = null
    private var current: PlayRequest? = null
    private var lastState: String? = null

    val isShowing: Boolean get() = layer.visibility == View.VISIBLE

    /** Plays [request] with [authorization] (the server's password, if any) on every request. */
    fun play(request: PlayRequest, authorization: String?) {
        val exo = playerFor(authorization)
        current = request
        lastState = null
        val item = MediaItem.Builder()
            .setUri(request.url)
            .setMimeType(request.mimeType())
            .setMediaMetadata(MediaMetadata.Builder().setTitle(request.title).setSubtitle(request.subtitle).build())
            .build()
        exo.setMediaItem(item)
        exo.prepare()
        exo.playWhenReady = true
        layer.visibility = View.VISIBLE
        view.keepScreenOn = true
        showBanner()
    }

    /** Shows the channel banner for a few seconds. */
    fun showBanner() {
        val request = current ?: return
        bannerTitle.text = request.bannerTitle()
        bannerSubtitle.text = request.subtitle.orEmpty()
        bannerSubtitle.visibility = if (request.subtitle.isNullOrBlank()) View.GONE else View.VISIBLE
        banner.visibility = View.VISIBLE
        main.removeCallbacks(hideBanner)
        main.postDelayed(hideBanner, BANNER_MS)
    }

    fun togglePause() {
        val exo = player ?: return
        exo.playWhenReady = !exo.playWhenReady
        showBanner()
    }

    /** Stops and hides the player. [report] tells the page it closed (not for an error). */
    fun close(report: Boolean = true) {
        val wasShowing = isShowing
        player?.stop()
        player?.clearMediaItems()
        current = null
        lastState = null
        main.removeCallbacks(hideBanner)
        banner.visibility = View.GONE
        layer.visibility = View.GONE
        view.keepScreenOn = false
        if (report && wasShowing) onEvent("closed", null)
    }

    fun release() {
        close(report = false)
        view.player = null
        player?.release()
        player = null
    }

    /** The player, rebuilt when the password changed so every request carries the new one. */
    private fun playerFor(authorization: String?): ExoPlayer {
        player?.let { if (playerAuth == authorization) return it }
        player?.release()
        val http = DefaultHttpDataSource.Factory()
            .setUserAgent("TsrustIPTV-FireTV/${BuildConfig.VERSION_NAME}")
            .setAllowCrossProtocolRedirects(false)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(20_000)
            .setDefaultRequestProperties(authorization?.let { mapOf("Authorization" to it) } ?: emptyMap())
        val exo = ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(http))
            .build()
        exo.setAudioAttributes(
            AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(),
            /* handleAudioFocus = */ true,
        )
        exo.addListener(listener)
        view.player = exo
        player = exo
        playerAuth = authorization
        return exo
    }

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            when (playbackState) {
                Player.STATE_BUFFERING -> report("buffering")
                Player.STATE_READY -> if (player?.playWhenReady == true) report("playing")
                Player.STATE_ENDED -> {
                    // A live stream that ends has stopped at the provider: back to the list.
                    report("ended")
                    close(report = false)
                }
                else -> Unit
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            // Fell behind a live stream's window (a long stall): rejoin at the live edge.
            if (error.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
                player?.seekToDefaultPosition()
                player?.prepare()
                return
            }
            close(report = false)
            report("error", messageFor(error))
        }
    }

    private fun report(state: String, message: String? = null) {
        if (state == lastState && message == null) return
        lastState = state
        onEvent(state, message)
    }

    private fun messageFor(error: PlaybackException): String {
        val reason = when (error.errorCode) {
            PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS ->
                if ((error.cause as? HttpDataSource.InvalidResponseCodeException)?.responseCode == 401) {
                    context.getString(R.string.player_error_auth)
                } else {
                    null
                }
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT -> context.getString(R.string.player_error_network)
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED,
            PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED -> context.getString(R.string.player_error_format)
            else -> null
        }
        return if (reason != null) "$reason (${error.errorCodeName})" else error.errorCodeName
    }

    private companion object {
        const val BANNER_MS = 4_000L
    }
}
