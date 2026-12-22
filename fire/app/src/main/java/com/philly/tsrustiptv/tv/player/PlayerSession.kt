// What the full-screen player does (a port of roku/app/components/screens/PlayerView.brs): one
// PlayerSession lives as long as the player is open. It owns the stream (through the shared
// PlayerEngine), carries out what the PlaybackPlan of core/PlayerLogic.kt decides, and holds
// everything PlayerScreen draws as Compose state. Main thread only.
//
// One stream at a time: every start releases the stream before it asks the catalog or the relay
// for anything, and a zap waits a moment so a burst of presses tunes only the channel it stops on.
// The one stream that is kept is Live TV's preview of the channel the player opens with: it is
// taken over as it plays (takeOver), and nothing is asked for.
// Nothing here logs an address; the log gets error codes and positions only.
package com.philly.tsrustiptv.tv.player

import android.content.Context
import android.net.ConnectivityManager
import android.os.SystemClock
import android.util.Log
import androidx.annotation.OptIn
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.key.KeyEvent
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter
import com.philly.tsrustiptv.core.Channel
import com.philly.tsrustiptv.core.Episode
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.Movie
import com.philly.tsrustiptv.core.NowEntry
import com.philly.tsrustiptv.core.NowNext
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Playable
import com.philly.tsrustiptv.core.PlaybackPlan
import com.philly.tsrustiptv.core.PlayerAction
import com.philly.tsrustiptv.core.PlayerFault
import com.philly.tsrustiptv.core.PlayerLogic
import com.philly.tsrustiptv.core.PlayerNote
import com.philly.tsrustiptv.core.Programme
import com.philly.tsrustiptv.core.StreamAddress
import com.philly.tsrustiptv.core.StreamError
import com.philly.tsrustiptv.core.StreamFacts
import com.philly.tsrustiptv.core.TrackInfo
import com.philly.tsrustiptv.core.isWatchedAt
import com.philly.tsrustiptv.core.nowSec
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.core.zapIndex
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.PlayRequest
import com.philly.tsrustiptv.tv.ui.PlayerResult
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLastChannelKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isSelectKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.pinErrorText
import com.philly.tsrustiptv.core.text
import com.philly.tsrustiptv.tv.ui.unlockPromptText
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

private const val TAG = "TsrPlayer"

/** Setting: { movie or episode ref: VideoScale name } of the picture shapes chosen per title. */
private const val SHAPES = "pictureShapes"
private const val SHAPES_MAX = 200

/** Which list lies over the picture. */
enum class PlayerPanel { NONE, CHANNELS, GUIDE }

/** The mini guide's content: loading, programmes, or why there are none. */
data class GuideState(val loading: Boolean = false, val programmes: List<Programme> = emptyList(), val message: String = "")

/** The Up next card: the next episode's line and when the card showed (unix s). */
data class UpNextState(val title: String, val shownAt: Long)

/** What survives the player closing, for as long as the app runs. */
private object PlayerMemory {
    /**
     * The live channel watched before the current one (the Last channel target), with its
     * request's group and per-channel groups. `filtered`: Hide mode was filtering lists when it
     * was kept, so its list holds no hidden channel.
     */
    class Previous(
        val sourceId: String,
        val list: List<Playable>,
        val index: Int,
        val item: Playable,
        val groupName: String,
        val groupIndex: Int?,
        val groupNames: Map<String, String>,
        val filtered: Boolean,
    )

    var previous: Previous? = null

    /**
     * The last relay stop sent. A new stream waits for it, so the relay has let go of the provider
     * first, also when the stop was sent outside the job that starts the stream (or by a player
     * that has closed since).
     */
    var relayStop: Job? = null

    /** Titles the relay had to convert in compat mode: their fallback skips copy. */
    val compatRefs = HashSet<String>()
}

private class VodState(var start: Int, var watched: Boolean) {
    var lastSave = nowSec()
    var duration = 0
    var upNextShown = false
    var upNextDismissed = false
}

class PlayerSession(
    private val app: App,
    private val nav: Navigator,
    private val context: Context,
    private val scope: CoroutineScope,
) {
    private val engine = app.player
    private val player get() = engine.player
    private val store = app.store

    /** The catalog, or local test servers in a debug check (PlayerDebug). */
    var backend: PlayerBackend = CatalogBackend(app)

    // ---- what plays ------------------------------------------------------------------------------

    private var req: PlayRequest? = null
    var mode by mutableStateOf("")
        private set
    private var kind = Kind.LIVE
    var sourceId = ""
        private set
    var list: List<Playable> = emptyList()
        private set

    /** The list as channels, for the channel overlay (empty for movies and episodes). */
    var channels: List<Channel> = emptyList()
        private set
    var index by mutableIntStateOf(0)
        private set
    var item by mutableStateOf<Playable?>(null)
        private set
    private var ref = ""
    private var vod: VodState? = null
    private var plan: PlaybackPlan? = null
    private var relaySourceId = ""

    // ---- what the screen draws -------------------------------------------------------------------

    var title by mutableStateOf("")
        private set
    var subtitle by mutableStateOf("")
        private set
    var groupLine by mutableStateOf("")
        private set
    var art by mutableStateOf("")
        private set
    var loading by mutableStateOf(false)
        private set
    var loadingText by mutableStateOf("")
        private set

    /** The error sentence while the error panel shows. */
    var error by mutableStateOf<String?>(null)
        private set
    var paused by mutableStateOf(false)
        private set
    var bannerVisible by mutableStateOf(false)
        private set
    var titleVisible by mutableStateOf(false)
        private set
    var barVisible by mutableStateOf(false)
        private set

    /** The bar shows its buttons and they hold focus. */
    var barButtons by mutableStateOf(false)
        private set
    var panel by mutableStateOf(PlayerPanel.NONE)
        private set
    var guide by mutableStateOf(GuideState())
        private set
    var infoVisible by mutableStateOf(false)
        private set
    var facts by mutableStateOf(StreamFacts())
        private set

    /** How many audio and subtitle tracks of the stream this device can play (the banner's badges). */
    var audioTracks by mutableIntStateOf(0)
        private set
    var subtitleTracks by mutableIntStateOf(0)
        private set

    /** True while a relay session plays (the info panel says so). */
    var relayed by mutableStateOf(false)
        private set
    var upNext by mutableStateOf<UpNextState?>(null)
        private set
    var positionSec by mutableIntStateOf(0)
        private set
    var durationSec by mutableIntStateOf(0)
        private set

    /** Where the seek keys have got to, -1 when no seek is pending. */
    var seekTarget by mutableIntStateOf(-1)
        private set
    var sleepEnds by mutableLongStateOf(0)
        private set
    var fade by mutableFloatStateOf(0f)
        private set

    /** The playback speed of the movie, episode or catch-up (1 is Normal); every title starts at 1. */
    var speed by mutableFloatStateOf(1f)
        private set

    /** Now, ticking, so clocks and progress bars move. */
    var clock by mutableLongStateOf(nowSec())
        private set
    var scale by mutableStateOf(VideoScale.FIT)
        private set
    var cues by mutableStateOf<List<Cue>>(emptyList())
        private set

    /** True once the stream that plays has drawn a frame; until then the screen is black. */
    var pictureOn by mutableStateOf(false)
        private set
    val nowCache = mutableStateMapOf<String, NowEntry>()
    val use24h: Boolean get() = store.str("timeFormat") == "24h"

    /** False while a menu or the PIN pad is open over the player. */
    var screenActive = true

    /** True while focus belongs on the picture: no list, row of buttons or Up next card is up. */
    val onPicture: Boolean
        get() = (panel == PlayerPanel.NONE || (panel == PlayerPanel.GUIDE && guide.programmes.isEmpty())) && !(barVisible && barButtons) && upNext == null

    /** True while a picture should be on screen: the TV must not dim. */
    val keepAwake: Boolean get() = item != null && error == null && !paused && !idleBehindPin

    /** The PIN pad is up with no stream behind it. */
    private var idleBehindPin by mutableStateOf(false)

    // ---- internals -------------------------------------------------------------------------------

    private var closed = false
    // A player opened while the app is stopped (a late Play, the Last channel start screen) gets no
    // ON_STOP: it starts away, and onStart plays it when the app comes back.
    private var background = !app.inFront
    private var resumeAt = 0
    // The channel or title whose stream was last asked for (during a zap pause `ref` is ahead).
    private var tunedRef = ""
    private var tunedItem: Playable? = null
    private var playingRef = ""
    private var playingItem: Playable? = null
    private var prevPending = false
    private var pendingPrev: PlayerMemory.Previous? = null
    // The Last channel target before requestStream last replaced it: a refused PIN at the end of a
    // zap burst puts it back when the channel it was replaced with is the one going back on.
    private var previousBefore: PlayerMemory.Previous? = null
    private var recorded = ""

    /** The ref the PIN pad is up for, "" when none is. */
    private var pinFor = ""
    private var sleepWarned = false
    private var everPlayed = false
    private var tracksChecked = false
    private var stallAsked = false
    private var noPicture = false
    private var streamStartedAt = 0L
    private var statusShown = false
    private var holdStart = 0L
    private var lastStep = 0L
    // The stream started last has played: a buffering after that is the stream running dry.
    private var streamPlayed = false
    // When the stream that plays was last sought (a seek buffers without running dry).
    private var seekedAt = 0L

    // How long a start waits for the network (elapsedRealtime), set when the app comes back.
    private var networkBy = 0L

    private var work: Job? = null
    private var zapJob: Job? = null
    private var hideJob: Job? = null
    private var barJob: Job? = null
    private var seekJob: Job? = null
    private var pingJob: Job? = null
    private var stallJob: Job? = null
    private var nowJob: Job? = null
    /** The channel nowJob fetches the listing of ("" for a cache-only ask). */
    private var nowJobId = ""
    private var overlayJob: Job? = null
    // What overlayJob marked as asked: the shared mark, the channels, and the entries it replaced.
    private var overlayMark: NowEntry? = null
    private var overlayAsked: List<Channel> = emptyList()
    private var overlayPrev: Map<String, NowEntry> = emptyMap()
    private var guideJob: Job? = null
    private var tickJob: Job? = null

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) = onState()

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = onState()

        override fun onPlayerError(error: PlaybackException) = onError(error)

        override fun onTracksChanged(tracks: Tracks) {
            audioTracks = tracksOf(C.TRACK_TYPE_AUDIO).size
            subtitleTracks = tracksOf(C.TRACK_TYPE_TEXT).size
            checkTracks(tracks)
        }

        override fun onCues(cueGroup: CueGroup) {
            cues = cueGroup.cues
        }

        override fun onRenderedFirstFrame() {
            pictureOn = true
        }

        override fun onPlaybackParametersChanged(playbackParameters: PlaybackParameters) = onSpeedChanged(playbackParameters.speed)
    }

    /** Called once when the player screen appears. */
    fun attach() {
        player.addListener(listener)
        tickJob = scope.launch {
            while (true) {
                delay(500)
                tick()
            }
        }
    }

    /** Called when the player screen goes: stops everything that still runs. */
    fun dispose() {
        shutdown()
        player.removeListener(listener)
    }

    // ---- start -----------------------------------------------------------------------------------

    /** Plays a request; called again while open, it switches stream. */
    fun open(request: PlayRequest) {
        if (closed) return
        closePanels()
        error = null
        upNext = null
        if (vod != null) saveVod()
        val (l, i) = PlayerLogic.locate(request.list, request.index, request.item)
        val newMode = request.mode.ifEmpty { "live" }
        // Leaving one live channel for another makes it the last channel.
        if (mode == "live" && item != null && newMode == "live") rememberPrevious()
        pendingPrev = null
        req = request
        mode = newMode
        sourceId = request.sourceId
        list = l
        channels = if (l.all { it is Channel }) l.filterIsInstance<Channel>() else emptyList()
        index = i
        item = request.item
        // The item says what it is (a request for an episode may have left `kind` at its default).
        kind = when (request.item) {
            is Channel -> Kind.LIVE
            is Movie -> Kind.MOVIE
            is Episode -> Kind.EPISODE
        }
        vod = null
        // Only a group goes here: the Guide's subtitle is a programme title.
        groupLine = groupNameOf(request.item)
        if (newMode == "live") tune(i, immediate = true) else startVod(request)
    }

    /**
     * The group of a channel of the list (Roku pv_groupName): its own from `groupNames` for a list
     * that mixes groups, else the request's. The parental checks and the banner use it.
     */
    private fun groupNameOf(it: Playable?): String {
        val r = req ?: return ""
        return it?.let { p -> r.groupNames[p.id] }?.takeIf { g -> g.isNotEmpty() } ?: r.groupName
    }

    /** The request's group index, for a channel of that group only (a hint where to find it). */
    private fun groupIndexOf(it: Playable?): Int? {
        val r = req ?: return null
        return if (groupNameOf(it) == r.groupName) r.groupIndex else null
    }

    /** Hide mode filters lists now: locked channels are left out of them. */
    private fun hideFiltering(): Boolean =
        app.parental.isEnabled() && app.parental.mode() == "hide" && !app.parental.isUnlocked()

    /**
     * The current ref is locked and the session isn't unlocked: the PIN comes first. In Ask mode as
     * needsPin; in Hide mode too, because a list loaded while unlocked still holds locked channels
     * (and a series its locked episodes) after the session locked with the app left.
     */
    private fun pinNeeded(it: Playable?): Boolean {
        val p = app.parental
        return p.isEnabled() && !p.isUnlocked() && p.isLocked(ref, groupNameOf(it))
    }

    private fun startVod(request: PlayRequest) {
        zapJob?.cancel()
        bannerVisible = false
        val it = request.item
        speed = 1f
        if (mode == "catchup") {
            kind = Kind.LIVE
            ref = ref(sourceId, Kind.LIVE, it.id)
        } else {
            ref = ref(sourceId, kind, it.id)
            scale = savedShape(ref)
            val saved = store.position(ref)
            val watched = store.isWatched(ref)
            vod = VodState(PlayerLogic.resumeFrom(request.startPosition, saved, request.fromStart, watched), watched).also { v ->
                // Until the stream reports its length, saves keep the one known.
                v.duration = saved?.d ?: 0
            }
        }
        resumeAt = 0
        barVisible = false
        barButtons = false
        seekTarget = -1
        positionSec = vod?.start ?: 0
        durationSec = 0
        title = request.title.ifEmpty { PlayerLogic.itemName(it) }
        subtitle = request.subtitle
        art = when (it) {
            is Movie -> it.poster
            is Episode -> it.still.ifEmpty { request.series?.poster.orEmpty() }
            is Channel -> ""
        }
        showTitle()
        if (pinNeeded(it)) {
            askPin()
            return
        }
        requestStream(vod?.start ?: 0)
    }

    // ---- live: tuning and zapping ----------------------------------------------------------------

    private fun rememberPrevious() {
        PlayerMemory.previous = previousOf(index, item) ?: return
    }

    /**
     * A tune that may stop at the PIN pad keeps the channel being left aside: it becomes the Last
     * channel target only once a stream is asked for (requestStream), and a refused PIN drops it.
     */
    private fun pendPrevious(i: Int = index, it: Playable? = item) {
        pendingPrev = previousOf(i, it)
    }

    private fun previousOf(i: Int, it: Playable?): PlayerMemory.Previous? {
        val r = req ?: return null
        it ?: return null
        return PlayerMemory.Previous(sourceId, list, i, it, r.groupName, r.groupIndex, r.groupNames, hideFiltering())
    }

    /** Shows the channel at `i` at once; its stream starts now, or after the zap pause. */
    private fun tune(i: Int, immediate: Boolean) {
        index = i
        item = list[i]
        ref = ref(sourceId, Kind.LIVE, list[i].id)
        kind = Kind.LIVE
        vod = null
        speed = 1f
        titleVisible = false
        barVisible = false
        barButtons = false
        seekTarget = -1
        art = ""
        error = null
        groupLine = groupNameOf(list[i])
        showBanner()
        // Only what is cached now: a listing fetch would hold the provider queue ahead of the
        // stream's address, so the fetch waits until that is answered (direct, relayStart).
        askNowNext(fetch = false)
        zapJob?.cancel()
        if (immediate) {
            startStream()
        } else {
            // The channel left is released now, not after the pause: its decoder is gone and the
            // provider has its slot back by the time the next is asked for. A locked one keeps
            // what plays: the PIN may be refused.
            if (!pinNeeded(list[i])) perform(PlayerAction.StopPlayer)
            zapJob = scope.launch {
                delay(PlayerLogic.ZAP_PAUSE_MS)
                startStream()
            }
        }
    }

    fun zap(step: Int) {
        if (list.size < 2 || channels.isEmpty()) {
            showBanner()
            return
        }
        // A zap from catch-up goes back to live TV.
        mode = "live"
        prevPending = true
        pendingPrev = null
        tune(zapIndex(index, step, list.size), immediate = false)
    }

    /** Back to the channel watched before this one. */
    fun lastChannel() {
        val p = PlayerMemory.previous
        val current = item
        if (p == null || current == null || (p.sourceId == sourceId && p.item.id == current.id)) {
            nav.toast(context.getString(R.string.player_no_last_channel))
            return
        }
        // Its source was deleted (or wiped by Reset) since: nothing of it can play.
        if (store.source(p.sourceId) == null) {
            PlayerMemory.previous = null
            nav.toast(context.getString(R.string.player_no_last_channel))
            return
        }
        // Kept while Hide mode wasn't filtering (unlocked, or controls off) and it filters now: the
        // channel or its list may be hidden, and Hide mode has no other check in the player.
        if (!p.filtered && hideFiltering()) {
            PlayerMemory.previous = null
            nav.toast(context.getString(R.string.player_no_last_channel))
            return
        }
        // A lock or hide added since it was kept: the channel, or the ones a zap reaches, may be
        // hidden now.
        fun hidden(c: Playable): Boolean =
            app.parental.isHidden(ref(p.sourceId, Kind.LIVE, c.id), p.groupNames[c.id]?.takeIf { it.isNotEmpty() } ?: p.groupName)
        if (hidden(p.item)) {
            PlayerMemory.previous = null
            nav.toast(context.getString(R.string.player_no_last_channel))
            return
        }
        fun switchTo() {
            if (mode == "live") pendPrevious() else pendingPrev = null
            // Whatever plays on the old source ends before the new one is asked for anything.
            endStream()
            val (l, i) = PlayerLogic.locate(p.list.filterNot(::hidden), p.index, p.item)
            sourceId = p.sourceId
            list = l
            channels = l.filterIsInstance<Channel>()
            req = req?.copy(mode = "live", sourceId = p.sourceId, list = l, groupName = p.groupName, groupIndex = p.groupIndex, groupNames = p.groupNames)
            mode = "live"
            closePanels()
            tune(i, immediate = true)
        }
        // A locked target asks for the PIN before anything changes: refused, what plays goes on
        // (pinRefused can't go back across sources).
        val par = app.parental
        if (par.isEnabled() && !par.isUnlocked() && par.isLocked(ref(p.sourceId, Kind.LIVE, p.item.id), p.groupNames[p.item.id]?.takeIf { it.isNotEmpty() } ?: p.groupName)) {
            nav.pin(context.getString(R.string.par_unlock_title), unlockPromptText(context, PlayerLogic.itemName(p.item))) { pin ->
                when {
                    closed || PlayerMemory.previous !== p -> null
                    par.checkPin(pin) -> {
                        switchTo()
                        null
                    }
                    else -> pinErrorText(context, par.pinError())
                }
            }
            return
        }
        switchTo()
    }

    /** Starts the stream of the current channel (after the zap pause, or at once), behind the PIN. */
    private fun startStream() {
        zapJob?.cancel()
        val it = item ?: return
        // A channel tuned after a zap burst makes the one that played "the one before".
        val was = playingItem
        if (prevPending && playingRef.isNotEmpty() && playingRef != ref && was != null) {
            pendPrevious(PlayerLogic.indexOfId(list, was.id), was)
        }
        prevPending = false
        if (pinNeeded(it)) {
            // This player has started nothing yet: a preview Live TV handed over stops, so nothing
            // plays behind the pad.
            if (plan == null) engine.stop()
            // No stream is asked for behind the pad, so the guide may go ahead (not while away).
            if (!stopped) askNowNext(fetch = true)
            askPin()
            return
        }
        Log.i(TAG, "tune ${index + 1} of ${list.size} (${it.javaClass.simpleName})")
        if (plan == null && !stopped && engine.holds(ref)) takeOver(it) else requestStream(0)
    }

    // ---- the stream ------------------------------------------------------------------------------

    /** Ends what plays and starts the current item direct from `at` seconds. */
    private fun requestStream(at: Int) {
        run(newPlan(item ?: return, at))
    }

    /**
     * Live TV's preview already plays this channel (it opened the player with its stream still
     * loaded): that stream goes on, on this screen's surface, instead of being ended and asked for
     * again, which would cost a whole tune and count a second connection in a row at the provider.
     * Everything else is as if this player had started it: the plan, the Last channel target, the
     * start checks, and whatever the stream reports from here on.
     */
    private fun takeOver(it: Playable) {
        // The plan's steps are left out: what they would end and ask for is the stream that plays.
        newPlan(it, 0)
        Log.i(TAG, "took over the preview's stream")
        newStream(context.getString(R.string.player_loading, PlayerLogic.itemName(it)))
        clearTrackChoices()
        // A stream that plays already reports nothing new: its tracks and state are read here.
        listener.onTracksChanged(player.currentTracks)
        onState()
        askNowNext(fetch = true)
    }

    /**
     * The bookkeeping of a new stream of `it`, the current item, from `at` seconds: its plan, and
     * what is known of the stream before it. Answers the steps that end what plays and start it.
     */
    private fun newPlan(it: Playable, at: Int): List<PlayerAction> {
        val old = plan?.stop(posNow()) ?: emptyList()
        pendingPrev?.let { p ->
            val old = PlayerMemory.previous
            if (old == null || old.sourceId != p.sourceId || old.item.id != p.item.id) previousBefore = old
            PlayerMemory.previous = p
        }
        pendingPrev = null
        idleBehindPin = false
        tunedRef = ref
        tunedItem = it
        val next = PlaybackPlan(mode, backend.relayOn(sourceId, mode, kind), startCompat = ref in PlayerMemory.compatRefs)
        plan = next
        relayed = false
        everPlayed = false
        stallAsked = false
        statusShown = false
        vod?.start = at
        resumeAt = at
        return old + next.start(at)
    }

    /** Ends the stream and its relay session, keeping the item. */
    private fun endStream() {
        run(plan?.stop(posNow()) ?: return)
    }

    /**
     * Carries out a plan's answer, in order. Steps that wait (a relay stop, the pause before a
     * retry, an address, a relay start) run one after the other in one job; a new answer replaces
     * the job still running, and leaving the player or the app ends it.
     */
    private fun run(actions: List<PlayerAction>) {
        if (actions.isEmpty()) return
        val waits = actions.any { it is PlayerAction.RelayStop || it is PlayerAction.Direct || it is PlayerAction.RelayStart }
        if (!waits) {
            actions.forEach { perform(it) }
            return
        }
        work?.cancel()
        work = scope.launch(start = CoroutineStart.UNDISPATCHED) {
            for (action in actions) {
                ensureActive()
                when (action) {
                    // Waited for, so the relay has let go of the provider before the next step.
                    is PlayerAction.RelayStop -> stopRelay(action.sid).join()
                    is PlayerAction.Wait -> delay(action.ms)
                    is PlayerAction.Direct -> direct(action)
                    is PlayerAction.RelayStart -> relayStart(action)
                    else -> perform(action)
                }
            }
        }
    }

    private fun perform(action: PlayerAction) {
        when (action) {
            PlayerAction.StopPlayer -> {
                pingJob?.cancel()
                stallJob?.cancel()
                engine.stop()
                cues = emptyList()
                pictureOn = false
            }
            is PlayerAction.Seek -> {
                seekedAt = SystemClock.elapsedRealtime()
                player.seekTo(action.sec * 1000L)
            }
            is PlayerAction.Status -> {
                statusShown = true
                loadingText = context.getString(if (action.note == PlayerNote.COMPAT) R.string.player_relay_compat else R.string.player_retrying)
            }
            is PlayerAction.Fail -> showError(streamErrorText(action.error))
            PlayerAction.OfferOthers -> offerOthers()
            is PlayerAction.PlayRelay -> playRelay(action)
            // The steps that wait run in `run`.
            is PlayerAction.RelayStop, is PlayerAction.Wait, is PlayerAction.Direct, is PlayerAction.RelayStart -> {}
        }
    }

    /** Ends a relay session. On the app's scope: it must finish even when the player closes. */
    private fun stopRelay(sid: String): Job {
        val source = relaySourceId.ifEmpty { sourceId }
        val b = backend
        Log.i(TAG, "relay stop")
        return app.scope.launch { b.relayStop(source, sid) }.also { PlayerMemory.relayStop = it }
    }

    /** Nothing starts while the app is away or the player has closed (a late seek, a late answer). */
    private val stopped: Boolean get() = background || closed

    /**
     * A zap (or a PIN pad for the channel zapped to) is on its way past the channel asked for: an
     * answer for it is dropped, as onError drops its errors. The pending start replaces it.
     */
    private val superseded: Boolean get() = mode == "live" && tunedRef != ref

    /**
     * Back from standby, the TV may take several seconds to join its Wi-Fi: no stream is asked for
     * until there is a network, or [networkBy] has passed. At any other time this waits for nothing.
     */
    private suspend fun awaitNetwork() {
        val network = context.getSystemService(ConnectivityManager::class.java) ?: return
        while (network.activeNetwork == null && SystemClock.elapsedRealtime() < networkBy) delay(200)
    }

    private suspend fun direct(action: PlayerAction.Direct) {
        if (stopped || superseded) return
        // What was asked for, not `item`: during a zap pause or behind the PIN pad that is already
        // the next channel, which must not start before its pause or its PIN.
        val it = tunedItem ?: return
        newStream(context.getString(R.string.player_loading, PlayerLogic.itemName(it)))
        relayed = false
        awaitNetwork()
        // The stream that was released has closed its connection before the next one is asked for.
        engine.awaitClosed()
        // And a relay session that held the provider has ended.
        PlayerMemory.relayStop?.join()
        if (stopped || superseded) return
        val r = req
        val span = if (mode == "catchup") PlayerLogic.catchupSpan(r?.start, r?.duration, r?.programme) else null
        val out = backend.streamUrl(sourceId, kind, it, span?.first, span?.second)
        if (stopped || (out is Outcome.Err && out.code == ErrorCode.CANCELLED)) return
        // The address is in: now the channel's guide may take the provider queue.
        if (item === it) askNowNext(fetch = true)
        if (superseded) return
        when (out) {
            is Outcome.Err -> showError(errorText(context, out))
            is Outcome.Ok -> {
                val address = out.data
                var type = PlayerEngine.typeOf(address)
                if (action.otherType) type = if (type == StreamType.HLS) StreamType.PROGRESSIVE else StreamType.HLS
                clearTrackChoices()
                // A seek made while a retry waited moved the start.
                val at = if (mode == "live") action.startSec else resumeAt
                engine.play(address, at * 1000L, type, playSpeed())
            }
        }
    }

    private suspend fun relayStart(action: PlayerAction.RelayStart) {
        if (stopped) return
        val it = tunedItem ?: return
        val p = plan ?: return
        if (superseded) {
            // Not sent: the plan ends without a stop for a start the relay never saw.
            p.stop()
            return
        }
        newStream(context.getString(if (action.mode == "compat") R.string.player_relay_compat else R.string.player_relay_start))
        relaySourceId = sourceId
        engine.awaitClosed()
        PlayerMemory.relayStop?.join()
        if (stopped) return
        if (superseded) {
            p.stop()
            return
        }
        Log.i(TAG, "relay start at ${action.ss} s, ${action.mode}")
        val out = if (action.mode == "live" && it is Channel) {
            backend.relayLive(sourceId, it)
        } else {
            backend.relayStart(sourceId, kind, it, action.ss, action.mode)
        }
        when (out) {
            is Outcome.Ok -> {
                // Answered after the app left: that session is given back at once.
                // Or for a channel a zap has left: the pending start asks for the next one.
                // The plan ends too, so a later stop sends no wildcard stop that could end another
                // device's session.
                if (stopped || superseded) {
                    stopRelay(out.data.sid)
                    p.stop()
                    return
                }
                run(p.relayStarted(out.data))
                if (item === it) askNowNext(fetch = true)
            }
            is Outcome.Err -> {
                if (out.code == ErrorCode.CANCELLED) return
                Log.w(TAG, "relay start failed (${out.code.id})")
                val answered = PlayerLogic.relayAnswered(out)
                if (superseded) {
                    // No message and no compat attempt for a channel a zap has left. A start that
                    // never answered may still hold the provider: stopped, and the plan ends so the
                    // pending start doesn't stop it again.
                    if (!answered) stopRelay("")
                    p.stop()
                    return
                }
                run(p.relayFailed(out.code, answered))
            }
        }
    }

    private fun playRelay(action: PlayerAction.PlayRelay) {
        if (stopped) return
        val stream = action.stream
        relayed = true
        vod?.start = stream.offset
        clearTrackChoices()
        // A movie's playlist grows like a live one; 1 ms pins the start to its beginning instead
        // of its newest end.
        engine.play(StreamAddress(stream.url, "hls"), startMs = if (mode == "live") 0 else 1, speed = playSpeed())
        pingJob?.cancel()
        if (stream.sid.isNotEmpty()) {
            val source = relaySourceId
            pingJob = scope.launch {
                while (true) {
                    delay(PlayerLogic.PING_MS)
                    backend.relayPing(source, stream.sid)
                }
            }
        }
    }

    /**
     * Every stream gets its own start checks (tracks, stall). The spinner says `text` unless the
     * plan just said something more telling ("Trying again").
     */
    private fun newStream(text: String) {
        loading = true
        if (!statusShown) loadingText = text
        statusShown = false
        tracksChecked = false
        noPicture = false
        streamPlayed = false
        streamStartedAt = SystemClock.elapsedRealtime()
    }

    /**
     * The audio and subtitle choices belong to the stream they were made on. Subtitles stay off
     * until chosen in the menu, except forced ones (a stream's "default" subtitle isn't shown).
     */
    private fun clearTrackChoices() {
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
            .clearOverridesOfType(C.TRACK_TYPE_TEXT)
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            .setIgnoredTextSelectionFlags(C.SELECTION_FLAG_DEFAULT)
            .build()
    }

    // ---- what the player reports -----------------------------------------------------------------

    private fun onState() {
        if (closed || background || item == null) return
        when (player.playbackState) {
            Player.STATE_BUFFERING -> {
                loading = true
                if (everPlayed) loadingText = context.getString(R.string.player_buffering)
                if (relayed && speed > 1f && streamPlayed && SystemClock.elapsedRealtime() - seekedAt > 5_000) relayTooSlow()
                watchStall()
            }
            Player.STATE_READY -> {
                stallJob?.cancel()
                loading = false
                loadingText = ""
                if (player.playWhenReady) {
                    paused = false
                    onPlaying()
                } else {
                    paused = true
                    if (mode == "live") showBanner() else showBar(barButtons)
                }
            }
            Player.STATE_ENDED -> {
                stallJob?.cancel()
                onEnded()
            }
            else -> stallJob?.cancel()
        }
    }

    private fun onPlaying() {
        val p = plan ?: return
        if (!everPlayed) Log.i(TAG, "playing after ${SystemClock.elapsedRealtime() - streamStartedAt} ms")
        everPlayed = true
        streamPlayed = true
        p.playing()
        // What plays is what was tuned: during a zap pause the banner is already on the next one.
        if (p.compatWorked) PlayerMemory.compatRefs.add(tunedRef)
        playingRef = tunedRef
        playingItem = tunedItem
        art = ""
        if (mode == "live") {
            recordHistory()
            if (bannerVisible) showBanner()
        } else {
            vod?.duration = duration()
            if (barVisible) showBar(barButtons)
        }
    }

    private fun onEnded() {
        val p = plan ?: return
        // A zap (or the PIN pad for the channel zapped to) is on its way to another channel: the
        // old one isn't restarted, its end only stops the player. Its relay session is stopped by
        // the next start (whose job waits for that stop before asking the provider), or by leaving.
        if (superseded) {
            perform(PlayerAction.StopPlayer)
            if (pinFor.isNotEmpty()) idleBehindPin = true
            return
        }
        val at = posNow()
        val actions = p.ended(at)
        if (actions != null) {
            // A live stream that ends is an error by another name; so is a relay that stops early.
            Log.w(TAG, "stream ended early")
            vod?.start = at
            loading = true
            run(actions)
        } else if (mode == "vod") {
            vodFinished()
        } else {
            close()
        }
    }

    @OptIn(UnstableApi::class)
    private fun onError(e: PlaybackException) {
        if (closed || background || item == null) return
        val p = plan ?: return
        val status = generateSequence(e as Throwable) { it.cause }
            .filterIsInstance<HttpDataSource.InvalidResponseCodeException>().firstOrNull()?.responseCode ?: 0
        val fault = when (e.errorCode) {
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
            PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS,
            PlaybackException.ERROR_CODE_IO_UNSPECIFIED,
            PlaybackException.ERROR_CODE_TIMEOUT,
            PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW,
            -> PlayerFault.NETWORK
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED,
            -> PlayerFault.PARSE
            PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
            PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED,
            PlaybackException.ERROR_CODE_DECODING_FAILED,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
            -> PlayerFault.DECODER
            in 6000..6999 -> PlayerFault.DRM
            else -> PlayerFault.OTHER
        }
        val error = PlayerLogic.streamError(status, fault)
        Log.w(TAG, "stream error ${e.errorCode} (${error.id})")
        // A zap is on its way to another channel: its start replaces this stream anyway. Behind the
        // PIN pad nothing plays now: the screen may dim.
        if (superseded) {
            if (pinFor.isNotEmpty()) idleBehindPin = true
            return
        }
        // The player is already idle here but still holds the failed stream's position; posNow()
        // would answer where this stream started.
        val at = if (mode == "live") 0 else p.position((player.currentPosition / 1000).toInt().coerceAtLeast(0))
        vod?.start = at
        resumeAt = at
        loading = true
        // Only a stream that never played can have been read as the wrong type.
        run(p.error(error, at, parse = fault == PlayerFault.PARSE && !everPlayed && !p.onRelay))
    }

    /**
     * A file with audio tracks and none this device decodes (or the same for its video) goes to
     * the relay, which converts it; without a relay the user hears why.
     */
    @OptIn(UnstableApi::class)
    private fun checkTracks(tracks: Tracks) {
        if (closed || tracksChecked || mode != "vod" || tracks.groups.isEmpty()) return
        tracksChecked = true
        fun undecodable(type: Int): Boolean {
            val groups = tracks.groups.filter { it.type == type }
            return groups.isNotEmpty() && groups.none { it.isSupported(true) }
        }
        val audio = undecodable(C.TRACK_TYPE_AUDIO)
        val video = undecodable(C.TRACK_TYPE_VIDEO)
        if (!audio && !video) return
        Log.w(TAG, "nothing decodable: audio $audio, video $video")
        noPicture = video
        val at = posNow()
        val actions = plan?.undecodable(at) ?: return
        if (actions.any { it is PlayerAction.RelayStart }) vod?.start = at
        run(actions)
    }

    /** 18 s of buffering is a stall; the plan says what to do about it. */
    private fun watchStall() {
        if (stallJob?.isActive == true) return
        stallJob = scope.launch {
            var since = SystemClock.elapsedRealtime()
            while (true) {
                delay(1000)
                if (player.playbackState != Player.STATE_BUFFERING) return@launch
                val now = SystemClock.elapsedRealtime()
                if (now - since >= PlayerLogic.STALL_MS) {
                    since = now
                    if (mode == "live" && tunedRef != ref) continue
                    Log.w(TAG, "stalled")
                    val at = posNow()
                    val actions = plan?.stalled(at) ?: emptyList()
                    if (actions.isNotEmpty()) {
                        vod?.start = at
                        run(actions)
                        return@launch
                    }
                }
                // A title no relay can take over that hasn't started after 25 s: say so once.
                if (mode == "vod" && !stallAsked && !everPlayed && plan?.onRelay != true && !backend.relayOn(sourceId, mode, kind) &&
                    now - streamStartedAt > 25_000 && screenActive
                ) {
                    stallAsked = true
                    nav.playerNotice(
                        context.getString(R.string.player_stall_title),
                        context.getString(R.string.player_stall_toast),
                        context.getString(R.string.player_keep_waiting),
                    ) { findOthers() }
                }
            }
        }
    }

    private fun offerOthers() {
        nav.playerNotice(
            context.getString(if (noPicture) R.string.player_no_picture_title else R.string.player_no_sound_title),
            context.getString(if (noPicture) R.string.player_no_picture_toast else R.string.player_no_sound_toast),
            context.getString(R.string.player_keep_watching),
        ) { findOthers() }
    }

    /** Leaves the player and searches for other versions of this title. */
    private fun findOthers() {
        close(search = PlayerLogic.searchTitle(req?.title.orEmpty().ifEmpty { PlayerLogic.itemName(item) }))
    }

    private fun streamErrorText(error: StreamError): String = context.getString(
        when (error) {
            StreamError.AUTH -> R.string.player_stream_auth
            StreamError.REFUSED -> R.string.player_stream_refused
            StreamError.NOT_FOUND -> R.string.player_stream_not_found
            StreamError.LIMIT -> R.string.player_stream_limit
            StreamError.UNSUPPORTED -> R.string.player_stream_unsupported
            StreamError.NETWORK -> R.string.player_stream_network
            StreamError.DRM -> R.string.player_stream_drm
            StreamError.UNKNOWN -> R.string.player_stream_unknown
        },
    )

    private fun showError(text: String) {
        if (vod != null) saveVod()
        // Nothing plays while the error shows, so the stream and any relay session end.
        endStream()
        loading = false
        loadingText = ""
        paused = false
        art = ""
        error = text
        upNext = null
        barVisible = false
        barButtons = false
        seekTarget = -1
        closePanels()
        if (mode == "live") showBanner()
    }

    /** Select or Play on the error: every retry is allowed again. */
    fun retry() {
        error = null
        if (mode == "live") startStream() else requestStream(vod?.start ?: resumeAt)
    }

    // ---- positions -------------------------------------------------------------------------------

    /**
     * The position in the title, in seconds; while nothing is loaded, where it will start. A live
     * channel has none: it always starts at its newest.
     */
    private fun posNow(): Int {
        if (mode == "live") return 0
        val p = plan
        if (p == null || player.playbackState == Player.STATE_IDLE) return if (p?.onRelay == true) p.position(0) else vod?.start ?: resumeAt
        return p.position((player.currentPosition / 1000).toInt().coerceAtLeast(0))
    }

    /** What the player has of the stream, in seconds (0 when unknown). */
    private fun playerDuration(): Int {
        val d = player.duration
        return if (d == C.TIME_UNSET || d <= 0) 0 else (d / 1000).toInt()
    }

    /** The title's full length in seconds (0 when unknown); a catch-up's is its programme's. */
    private fun duration(): Int {
        val d = plan?.duration(playerDuration()) ?: playerDuration()
        if (d > 0 || mode != "catchup") return d
        val r = req
        return PlayerLogic.catchupSpan(r?.start, r?.duration, r?.programme).second
    }

    private fun tick() {
        if (closed || background) return
        val now = nowSec()
        clock = now
        sleepTick(now)
        if (infoVisible) updateFacts()
        if (mode == "live" || item == null) return
        val p = posNow()
        val d = duration()
        if (seekTarget < 0) positionSec = p
        durationSec = d
        val v = vod ?: return
        if (mode != "vod" || player.playbackState != Player.STATE_READY || plan?.session?.loading == true) return
        if (d > 0) v.duration = d
        if (p > 0 && PlayerLogic.saveDue(v.lastSave, now)) saveVod()
        if (!v.watched && d > 0 && isWatchedAt(p, d)) {
            v.watched = true
            store.setWatched(ref, true)
        }
        val card = upNext
        if (card != null) {
            if (PlayerLogic.countdown(card.shownAt, now) <= 0) playNext()
        } else if (!v.upNextShown && !v.upNextDismissed && PlayerLogic.upNextDue(p, d) && hasNext() && screenActive) {
            // (With a menu open the card waits until it closes.)
            showUpNext()
        }
    }

    /** Saves the resume point, with the series and label of an episode. */
    private fun saveVod() {
        val v = vod ?: return
        val it = item ?: return
        val r = req ?: return
        val p = posNow()
        v.lastSave = nowSec()
        if (p <= 0 || ref.isEmpty()) return
        val d = duration().takeIf { it > 0 } ?: v.duration
        if (it is Episode) {
            val (s, e) = PlayerLogic.episodeKeys(sourceId, it, r.seriesRef, r.series, r.seriesId, r.season)
            store.setPosition(ref, PlayerLogic.savedName(r.title, it, namesShow = s != null, label = e), p, d, s, e)
        } else {
            store.setPosition(ref, PlayerLogic.savedName(r.title, it, namesShow = false, label = ""), p, d)
        }
    }

    // ---- movies and episodes ---------------------------------------------------------------------

    private fun vodFinished() {
        if (vod != null) {
            store.setWatched(ref, true)
            store.clearPosition(ref)
            vod = null
        }
        if (hasNext()) playNext() else close()
    }

    private fun hasNext(): Boolean = kind == Kind.EPISODE && store.bool("upNext") && PlayerLogic.nextIndex(list.size, index) >= 0

    private fun showUpNext() {
        val v = vod ?: return
        val next = list[index + 1]
        v.upNextShown = true
        upNext = UpNextState(
            if (next is Episode) PlayerLogic.episodeSubtitle(req?.season ?: 0, next) else PlayerLogic.itemName(next),
            nowSec(),
        )
        barVisible = false
        barButtons = false
    }

    fun dismissUpNext() {
        upNext = null
        vod?.upNextDismissed = true
    }

    /** Plays the next episode in the list (Up next, or the end of this one). */
    fun playNext() {
        upNext = null
        val i = PlayerLogic.nextIndex(list.size, index)
        val r = req
        if (i < 0 || r == null) {
            close()
            return
        }
        if (vod != null) {
            store.setWatched(ref, true)
            store.clearPosition(ref)
            vod = null
        }
        val next = list[i]
        // The next episode resumes where it was left, whatever this one was started with.
        var nextReq = r.copy(item = next, list = list, index = i, startPosition = 0, fromStart = false)
        // A request that carries its series titles every episode with the show; others name it.
        nextReq = if (r.seriesRef.isNullOrEmpty() && r.series == null) {
            nextReq.copy(title = PlayerLogic.itemName(next))
        } else if (next is Episode) {
            nextReq.copy(subtitle = PlayerLogic.episodeSubtitle(r.season ?: 0, next))
        } else {
            nextReq
        }
        open(nextReq)
    }

    fun togglePause() {
        if (player.playbackState != Player.STATE_READY) return
        player.playWhenReady = !player.playWhenReady
    }

    /**
     * A seek key. Presses in a row add up (the bar previews the target) and one seek follows 0.6 s
     * after the last, so the stream doesn't rebuffer at every press; a held key steps further the
     * longer it is held.
     */
    private fun seekKey(direction: Int, fast: Boolean, repeat: Boolean) {
        val now = SystemClock.uptimeMillis()
        if (!repeat) {
            holdStart = now
        } else if (now - lastStep < PlayerLogic.SEEK_REPEAT_MS) {
            return
        }
        lastStep = now
        seekBy(direction * PlayerLogic.seekStep(if (fast) PlayerLogic.SEEK_STEP_FAST else PlayerLogic.SEEK_STEP, now - holdStart))
    }

    fun seekBy(seconds: Int) {
        if (mode == "live" || error != null) return
        if (plan?.onRelay != true && player.playbackState == Player.STATE_READY && !player.isCurrentMediaItemSeekable) {
            nav.toast(context.getString(R.string.player_no_seek))
            return
        }
        val base = if (seekTarget >= 0) seekTarget else posNow()
        seekTarget = PlayerLogic.seekTarget(base, seconds, duration())
        positionSec = seekTarget
        seekJob?.cancel()
        seekJob = scope.launch {
            delay(PlayerLogic.SEEK_COMMIT_MS)
            seekCommit()
        }
        showBar(barButtons)
    }

    private fun seekCommit() {
        if (stopped) return
        val target = seekTarget
        if (target < 0) return
        seekTarget = -1
        seekJob?.cancel()
        val p = plan ?: return
        if (!p.onRelay && player.playbackState == Player.STATE_IDLE) {
            // Nothing is loaded while a retry waits its turn: it starts at the target.
            vod?.start = target
            resumeAt = target
            positionSec = target
            return
        }
        val actions = p.seek(target, playerDuration())
        if (actions.any { it is PlayerAction.RelayStart }) {
            // Outside the relay's playlist: the relay starts again at the target.
            vod?.start = target
            loading = true
        }
        positionSec = target
        run(actions)
    }

    /** Seeks straight to `target` seconds (Start over). */
    fun seekTo(target: Int) {
        if (mode == "live" || error != null) return
        seekTarget = target
        seekCommit()
        showBar(barButtons)
    }

    // ---- the controls bar ------------------------------------------------------------------------

    /** Shows the bar; `withButtons` puts focus on its buttons (else it shows progress only). */
    fun showBar(withButtons: Boolean) {
        if (mode == "live" || error != null || upNext != null) return
        titleVisible = false
        barVisible = true
        barButtons = withButtons
        barJob?.cancel()
        barJob = scope.launch {
            // Hides after 5 s without keys, but never while paused or seeking.
            do delay(PlayerLogic.HIDE_MS) while (paused || seekTarget >= 0)
            hideBar()
        }
    }

    fun hideBar() {
        barJob?.cancel()
        barVisible = false
        barButtons = false
    }

    /** A button of the bar. */
    fun barAction(id: String) {
        showBar(true)
        when (id) {
            "playpause" -> togglePause()
            "back10" -> seekBy(-10)
            "fwd30" -> seekBy(30)
            "audio" -> audioMenu()
            "subs" -> subtitleMenu()
            "restart" -> seekTo(0)
            "more" -> openMenu()
        }
    }

    // ---- the banner and its guide data -----------------------------------------------------------

    fun showBanner() {
        if (mode != "live" || item == null) return
        bannerVisible = true
        hideJob?.cancel()
        hideJob = scope.launch {
            do delay(PlayerLogic.HIDE_MS) while (paused || error != null)
            bannerVisible = false
        }
    }

    private fun toggleBanner() {
        if (bannerVisible) {
            hideJob?.cancel()
            bannerVisible = false
        } else {
            showBanner()
        }
    }

    /**
     * Now and next of the current live channel (kept for 10 minutes, or until the programme ends).
     * Without `fetch` only cached listings answer.
     */
    private fun askNowNext(fetch: Boolean) {
        if (mode != "live") return
        val channel = item as? Channel ?: return
        // Another channel's listing fetch would hold the provider queue ahead of this one's
        // stream, even when this channel needs no listing.
        if (nowJobId != channel.id) cancelNowJob()
        val now = nowSec()
        if (PlayerLogic.staleChannels(listOf(channel), 0..0, nowCache, now).isEmpty()) return
        cancelNowJob()
        // Only the ask that may fetch marks the channel as asked; a cache-only look must not hold
        // off the fetch that follows.
        if (fetch) nowCache[channel.id] = NowEntry(now)
        nowJobId = if (fetch) channel.id else ""
        val source = sourceId
        nowJob = scope.launch { storeNowNext(backend.nowNext(source, listOf(channel), fetch)) }
    }

    /** Stops nowJob; a channel it marked as asked without an answer is asked again next visit. */
    private fun cancelNowJob() {
        val job = nowJob
        if (job != null && job.isActive && nowJobId.isNotEmpty() && nowCache[nowJobId]?.now == null) {
            nowCache.remove(nowJobId)
        }
        job?.cancel()
        nowJobId = ""
    }

    /** Guide data for the channel overlay's rows around the focused one. */
    fun askOverlayGuide(focused: Int) {
        if (panel != PlayerPanel.CHANNELS || channels.isEmpty()) return
        val now = nowSec()
        val rows = PlayerLogic.window(focused, channels.size, 4, 10)
        if (PlayerLogic.staleChannels(channels, rows, nowCache, now).isEmpty()) return
        // The batch still running is dropped; its rows still in view are part of this ask (listings it
        // already fetched come back from the disk cache).
        cancelOverlayJob()
        val stale = PlayerLogic.staleChannels(channels, rows, nowCache, now)
        if (stale.isEmpty()) return
        val mark = NowEntry(now)
        overlayPrev = stale.mapNotNull { c -> nowCache[c.id]?.let { c.id to it } }.toMap()
        stale.forEach { nowCache[it.id] = mark }
        overlayMark = mark
        overlayAsked = stale
        val source = sourceId
        overlayJob = scope.launch {
            var ask = stale
            while (true) {
                val out = backend.nowNext(source, ask)
                val data = out.getOrNull() ?: break
                storeNowNext(out)
                // Channels past the guide's fetch cap are left out of the answer: they are asked
                // again while answers make progress (a channel without an id never is answered).
                val left = ask.filter { it.id.isNotEmpty() && it.id !in data && nowCache[it.id] === mark }
                if (left.isEmpty() || data.isEmpty()) break
                ask = left
            }
        }
    }

    /** Stops the overlay's batch; the rows it marked without an answer are asked again next time. */
    private fun cancelOverlayJob() {
        val job = overlayJob ?: return
        overlayJob = null
        if (job.isActive) {
            val mark = overlayMark
            for (c in overlayAsked) {
                if (nowCache[c.id] !== mark) continue
                val prev = overlayPrev[c.id]
                if (prev != null) nowCache[c.id] = prev else nowCache.remove(c.id)
            }
        }
        job.cancel()
        overlayAsked = emptyList()
        overlayPrev = emptyMap()
        overlayMark = null
    }

    private fun storeNowNext(out: Outcome<Map<String, NowNext>>) {
        val data = out.getOrNull() ?: return
        val now = nowSec()
        for ((id, v) in data) nowCache[id] = NowEntry(now, v.now, v.next)
    }

    /** The channel that plays goes into Recently watched, with the group it came from. */
    private fun recordHistory() {
        val it = tunedItem ?: return
        if (recorded == tunedRef) return
        recorded = tunedRef
        store.addHistory(tunedRef, PlayerLogic.itemName(it), groupIndexOf(it))
    }

    // ---- channel list and mini guide -------------------------------------------------------------

    private fun openChannels() {
        if (channels.isEmpty()) return
        closePanels()
        hideJob?.cancel()
        bannerVisible = false
        panel = PlayerPanel.CHANNELS
    }

    fun overlaySelected(i: Int) {
        if (i !in list.indices) return
        closePanels()
        if (i == index && mode == "live" && error == null) {
            showBanner()
            return
        }
        if (mode == "live") pendPrevious() else pendingPrev = null
        mode = "live"
        tune(i, immediate = true)
    }

    private fun openGuide() {
        val channel = item as? Channel ?: return
        closePanels()
        hideJob?.cancel()
        bannerVisible = false
        guide = GuideState(loading = true)
        panel = PlayerPanel.GUIDE
        val now = nowSec()
        val back = if (channel.archive) 24 * 3600 else 3 * 3600
        val source = sourceId
        guideJob?.cancel()
        guideJob = scope.launch {
            guide = when (val out = backend.guide(source, channel, now - back, now + 12 * 3600)) {
                is Outcome.Err -> GuideState(message = errorText(context, out))
                is Outcome.Ok ->
                    if (out.data.isEmpty()) GuideState(message = context.getString(R.string.player_guide_empty)) else GuideState(programmes = out.data)
            }
        }
    }

    /** Select on a programme: one with an archive plays from its start (catch-up). */
    fun guideSelected(programme: Programme) {
        val channel = item as? Channel ?: return
        val r = req ?: return
        closePanels()
        if (!PlayerLogic.canCatchUp(channel, programme, nowSec())) {
            showBanner()
            return
        }
        open(
            PlayRequest(
                mode = "catchup", sourceId = sourceId, item = channel, list = list, index = index, programme = programme,
                title = programme.title, subtitle = channel.name, kind = Kind.LIVE, groupName = r.groupName, groupIndex = r.groupIndex,
                groupNames = r.groupNames,
            ),
        )
    }

    fun closePanels() {
        panel = PlayerPanel.NONE
        cancelOverlayJob()
        guideJob?.cancel()
    }

    // ---- PIN -------------------------------------------------------------------------------------

    private fun askPin() {
        loading = false
        // A start still waiting for what was asked before (a relay stop, an address) is dropped:
        // nothing new plays behind the pad.
        if (tunedRef != ref) work?.cancel()
        // Nothing plays behind the pad (the stream was given back while the app was away, or it
        // ended): the screen may dim. A stream started later clears it (requestStream).
        idleBehindPin = player.playbackState == Player.STATE_IDLE
        val asked = ref
        // One pad per ref: coming back to the app with the pad still up doesn't stack another.
        if (pinFor == asked) return
        pinFor = asked
        nav.pin(
            context.getString(R.string.par_unlock_title),
            unlockPromptText(context, PlayerLogic.itemName(item)),
            onCancel = {
                if (pinFor == asked) pinFor = ""
                idleBehindPin = false
                if (asked == ref) pinRefused()
            },
        ) { pin ->
            when {
                asked != ref -> {
                    if (pinFor == asked) pinFor = ""
                    null
                }
                app.parental.checkPin(pin) -> {
                    if (pinFor == asked) pinFor = ""
                    // Catch-up has no VodState: it resumes from where release() left it.
                    requestStream(vod?.start ?: if (mode == "catchup") resumeAt else 0)
                    null
                }
                else -> pinErrorText(context, app.parental.pinError())
            }
        }
    }

    /** No PIN: back to the channel that was playing, or out of the player when nothing was. */
    private fun pinRefused() {
        // The channel that was left is the Last channel target still.
        pendingPrev = null
        val was = playingItem
        // Only on the same source: after Last channel to another source, the list is that source's.
        if (was != null && playingRef != ref && mode == "live" && playingRef == ref(sourceId, Kind.LIVE, was.id)) {
            val i = PlayerLogic.indexOfId(list, was.id)
            if (i >= 0) {
                index = i
                item = list[i]
                ref = playingRef
                groupLine = groupNameOf(was)
                // A channel of the burst that never played made this one the Last channel target:
                // the one before goes back.
                if (PlayerMemory.previous?.let { pv -> pv.sourceId == sourceId && pv.item.id == was.id } == true) {
                    PlayerMemory.previous = previousBefore
                }
                // Its stream was given back while the app was away, or ended behind the pad, or
                // what plays (or loads) is another channel asked for since: start it again.
                val state = player.playbackState
                if (tunedRef != ref || (state != Player.STATE_READY && state != Player.STATE_BUFFERING)) startStream()
                showBanner()
                return
            }
        }
        // Whatever still plays behind the pad is not what was refused.
        if (player.playbackState != Player.STATE_READY || tunedRef != ref) close()
    }

    // ---- options menu ----------------------------------------------------------------------------

    /** The picture shapes of the Picture shape list: the full name, then the short one the options panel shows. */
    private val shapes = listOf(
        Triple(VideoScale.FIT, R.string.player_aspect_fit, R.string.player_aspect_fit_short),
        Triple(VideoScale.WIDE, R.string.player_aspect_wide, R.string.player_aspect_wide_short),
        Triple(VideoScale.FLAT, R.string.player_aspect_flat, R.string.player_aspect_flat_short),
        Triple(VideoScale.NARROW, R.string.player_aspect_narrow, R.string.player_aspect_narrow_short),
        Triple(VideoScale.STRETCH, R.string.player_aspect_stretch, R.string.player_aspect_stretch_short),
        Triple(VideoScale.ZOOM, R.string.player_aspect_zoom, R.string.player_aspect_zoom_short),
    )

    /** The options panel (Menu): each line with its current setting. */
    fun openMenu() {
        val it = item ?: return
        val items = ArrayList<PlayerOption>()
        val audio = if (tracksOf(C.TRACK_TYPE_AUDIO).size > 1) selectedTrackLabel(C.TRACK_TYPE_AUDIO) else ""
        items.add(PlayerOption("audio", context.getString(R.string.player_audio), audio))
        val subtitles = if (tracksOf(C.TRACK_TYPE_TEXT).isEmpty()) "" else selectedTrackLabel(C.TRACK_TYPE_TEXT).ifEmpty { context.getString(R.string.player_subtitles_off) }
        items.add(PlayerOption("subtitles", context.getString(R.string.player_subtitles), subtitles))
        val sleep = if (sleepEnds > 0) sleepLeftText(sleepEnds - nowSec()) else context.getString(R.string.player_sleep_off)
        items.add(PlayerOption("sleep", context.getString(R.string.player_sleep), sleep))
        if (mode != "live") {
            val value = if (speed == 1f) context.getString(R.string.player_speed_normal) else PlayerLogic.speedText(speed)
            items.add(PlayerOption("speed", context.getString(R.string.player_speed), value))
        }
        items.add(PlayerOption("aspect", context.getString(R.string.player_aspect), shapes.firstOrNull { s -> s.first == scale }?.let { s -> context.getString(s.third) }.orEmpty()))
        items.add(PlayerOption("info", context.getString(if (infoVisible) R.string.player_hide_info else R.string.player_stream_info)))
        if (mode == "live" || mode == "catchup") {
            val favorite = store.isFavorite(ref(sourceId, Kind.LIVE, it.id))
            items.add(PlayerOption("fav", context.getString(if (favorite) R.string.player_remove_favorite else R.string.player_add_favorite)))
        }
        if (mode == "live") items.add(PlayerOption("last", context.getString(R.string.player_last_channel)))
        if (mode == "catchup") items.add(PlayerOption("live", context.getString(R.string.player_watch_live)))
        if (mode == "vod") {
            val watched = store.isWatched(ref)
            items.add(PlayerOption(if (watched) "unwatched" else "watched", context.getString(if (watched) R.string.player_mark_unwatched else R.string.player_mark_watched)))
            items.add(PlayerOption("restart", context.getString(R.string.player_restart)))
        }
        nav.playerMenu(context.getString(R.string.player_options_title), items, context = PlayerLogic.itemName(it)) { id -> menuChosen(id) }
    }

    private fun menuChosen(id: String) {
        if (closed || item == null) return
        // Back from a choice list goes back to the options.
        val back = ::openMenu
        when (id) {
            "audio" -> audioMenu(back)
            "subtitles" -> subtitleMenu(back)
            "sleep" -> nav.playerMenu(
                context.getString(R.string.player_sleep),
                PlayerLogic.sleepChoices.map { n ->
                    val label = if (n == 0) context.getString(R.string.player_sleep_off) else context.getString(R.string.player_sleep_minutes, n)
                    PlayerOption(n.toString(), label, checked = n == 0 && sleepEnds <= 0)
                },
                onBack = back,
            ) { chosen -> setSleep(chosen.toIntOrNull() ?: 0) }
            "speed" -> nav.playerMenu(
                context.getString(R.string.player_speed),
                PlayerLogic.speedChoices.map { s ->
                    PlayerOption(s.toString(), if (s == 1f) context.getString(R.string.player_speed_normal) else PlayerLogic.speedText(s), checked = speed == s)
                },
                onBack = back,
            ) { chosen -> chosen.toFloatOrNull()?.let { s -> chooseSpeed(s) } }
            "info" -> {
                infoVisible = !infoVisible
                if (infoVisible) updateFacts()
            }
            "fav" -> toggleFavorite()
            "last" -> lastChannel()
            "live" -> {
                mode = "live"
                tune(index, immediate = true)
            }
            "watched" -> {
                store.setWatched(ref, true)
                vod?.watched = true
                nav.toast(context.getString(R.string.player_watched), ToastKind.Success)
            }
            "unwatched" -> {
                store.setWatched(ref, false)
                vod?.watched = false
                nav.toast(context.getString(R.string.player_unwatched))
            }
            "restart" -> seekTo(0)
            "aspect" -> nav.playerMenu(
                context.getString(R.string.player_aspect),
                shapes.map { (s, label, _) -> PlayerOption(s.name, context.getString(label), checked = scale == s) },
                onBack = back,
            ) { chosen ->
                scale = VideoScale.of(chosen)
                if (mode == "vod") saveShape(ref, scale)
            }
        }
    }

    // ---- playback speed --------------------------------------------------------------------------

    /** What a stream of this title starts at: its speed, never anything but Normal for live. */
    private fun playSpeed(): Float = if (mode == "live") 1f else speed

    private fun chooseSpeed(s: Float) {
        if (mode == "live") return
        speed = s
        player.setPlaybackSpeed(s)
    }

    /**
     * ExoPlayer plays at another speed than the one chosen: the sound goes to the TV or receiver
     * as it is (passthrough), and only decoded sound can change speed. The title plays at Normal.
     */
    private fun onSpeedChanged(actual: Float) {
        if (closed || speed == 1f || abs(actual - speed) < 0.01f) return
        Log.i(TAG, "speed ${PlayerLogic.speedText(speed)} refused, ${PlayerLogic.speedText(actual)}")
        speed = 1f
        player.setPlaybackSpeed(1f)
        nav.toast(context.getString(R.string.player_speed_refused))
    }

    /**
     * The relay sends a title at normal speed with about 90 s read ahead, so faster playback runs
     * that lead out and then stops to load every few seconds: back to Normal.
     */
    private fun relayTooSlow() {
        Log.i(TAG, "relay ran dry at ${PlayerLogic.speedText(speed)}")
        speed = 1f
        player.setPlaybackSpeed(1f)
        nav.toast(context.getString(R.string.player_speed_relay))
    }

    /** The picture shape chosen for this movie or episode before, else FIT. */
    private fun savedShape(ref: String): VideoScale = VideoScale.of((store.setting(SHAPES) as? JsonObject)?.get(ref).text())

    /** Remembers the shape for `ref` (FIT forgets it); the oldest go past [SHAPES_MAX]. */
    private fun saveShape(ref: String, shape: VideoScale) {
        val all = LinkedHashMap((store.setting(SHAPES) as? JsonObject) ?: emptyMap())
        all.remove(ref)
        if (shape != VideoScale.FIT) all[ref] = JsonPrimitive(shape.name)
        while (all.size > SHAPES_MAX) all.remove(all.keys.first())
        store.setSetting(SHAPES, JsonObject(all))
    }

    /** The tracks of one type this device can play, as (group, track index). */
    @OptIn(UnstableApi::class)
    private fun tracksOf(type: Int): List<Pair<Tracks.Group, Int>> {
        val out = ArrayList<Pair<Tracks.Group, Int>>()
        for (group in player.currentTracks.groups) {
            if (group.type != type) continue
            for (i in 0 until group.length) if (group.isTrackSupported(i, true)) out.add(group to i)
        }
        return out
    }

    @OptIn(UnstableApi::class)
    private fun trackLabel(format: Format, n: Int): String {
        // Subtitles are parsed as they are read: their own format is then in `codecs`.
        val codec = format.sampleMimeType.takeIf { it != MimeTypes.APPLICATION_MEDIA3_CUES } ?: format.codecs.orEmpty()
        val info = TrackInfo(format.language.orEmpty(), format.label.orEmpty(), codec, format.channelCount)
        return PlayerLogic.trackLabel(info).ifEmpty { context.getString(R.string.player_track, n) }
    }

    /** The label of the track of `type` that plays, "" when none of them does. */
    private fun selectedTrackLabel(type: Int): String {
        val tracks = tracksOf(type)
        val n = tracks.indexOfFirst { (group, i) -> group.isTrackSelected(i) }
        if (n < 0) return ""
        val (group, i) = tracks[n]
        return trackLabel(group.getTrackFormat(i), n + 1)
    }

    /** The audio track list; `back` (from the options panel) is where Back goes, else it closes. */
    private fun audioMenu(back: (() -> Unit)? = null) {
        val tracks = tracksOf(C.TRACK_TYPE_AUDIO)
        if (tracks.size <= 1) {
            nav.toast(context.getString(R.string.player_no_audio_tracks))
            return
        }
        val items = tracks.mapIndexed { n, (group, i) ->
            PlayerOption(n.toString(), trackLabel(group.getTrackFormat(i), n + 1), checked = group.isTrackSelected(i))
        }
        nav.playerMenu(context.getString(R.string.player_audio), items, onBack = back) { chosen ->
            val (group, i) = tracks.getOrNull(chosen.toIntOrNull() ?: -1) ?: return@playerMenu
            player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, i))
                .build()
        }
    }

    /** The subtitle list; `back` as for [audioMenu]. */
    private fun subtitleMenu(back: (() -> Unit)? = null) {
        val tracks = tracksOf(C.TRACK_TYPE_TEXT)
        if (tracks.isEmpty()) {
            nav.toast(context.getString(R.string.player_no_subtitles))
            return
        }
        val on = tracks.any { (group, i) -> group.isTrackSelected(i) }
        val items = ArrayList<PlayerOption>()
        items.add(PlayerOption("off", context.getString(R.string.player_subtitles_off), checked = !on))
        tracks.forEachIndexed { n, (group, i) ->
            items.add(PlayerOption(n.toString(), trackLabel(group.getTrackFormat(i), n + 1), checked = group.isTrackSelected(i)))
        }
        nav.playerMenu(context.getString(R.string.player_subtitles), items, onBack = back) { chosen ->
            val params = player.trackSelectionParameters.buildUpon()
            val pick = tracks.getOrNull(chosen.toIntOrNull() ?: -1)
            if (pick == null) {
                params.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                cues = emptyList()
            } else {
                params.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                params.setOverrideForType(TrackSelectionOverride(pick.first.mediaTrackGroup, pick.second))
            }
            player.trackSelectionParameters = params.build()
        }
    }

    private fun toggleFavorite() {
        val it = item ?: return
        val name = PlayerLogic.itemName(it)
        val added = store.toggleFavorite(ref(sourceId, Kind.LIVE, it.id), name, groupIndexOf(it))
        if (added) {
            nav.toast(context.getString(R.string.player_fav_added, name), ToastKind.Success)
        } else {
            nav.toast(context.getString(R.string.player_fav_removed, name))
        }
    }

    // ---- sleep timer -----------------------------------------------------------------------------

    private fun setSleep(minutes: Int) {
        sleepWarned = false
        fade = 0f
        if (minutes <= 0) {
            sleepEnds = 0
            nav.toast(context.getString(R.string.player_sleep_canceled))
            return
        }
        sleepEnds = nowSec() + minutes * 60
        nav.toast(context.getString(R.string.player_sleep_set, minutes), ToastKind.Success)
    }

    /** "14 min" (rounded up) or "45 s" in the last minute. */
    fun sleepLeftText(remaining: Long): String {
        val minutes = PlayerLogic.sleepMinutes(remaining)
        return if (minutes > 0) {
            context.getString(R.string.player_sleep_left, minutes)
        } else {
            context.getString(R.string.player_sleep_left_sec, remaining.coerceIn(0, 59).toInt())
        }
    }

    /**
     * The last 30 s fade the picture to black, a minute before the end a toast warns, and at zero
     * live TV stops and a movie pauses.
     */
    private fun sleepTick(now: Long) {
        if (sleepEnds <= 0) return
        val remain = sleepEnds - now
        fade = PlayerLogic.sleepFade(remain)
        if (remain <= 60 && !sleepWarned) {
            sleepWarned = true
            nav.toast(context.getString(R.string.player_sleep_warning))
        }
        if (remain > 0) return
        sleepEnds = 0
        sleepWarned = false
        fade = 0f
        nav.toast(context.getString(R.string.player_sleep_done))
        if (mode == "vod") {
            player.playWhenReady = false
            saveVod()
        } else {
            close()
        }
    }

    // ---- stream info -----------------------------------------------------------------------------

    /** What the player reports, once a second while the panel is open (never the address). */
    @OptIn(UnstableApi::class)
    private fun updateFacts() {
        val video = player.videoFormat
        val audio = player.audioFormat
        val size = player.videoSize
        val container = when (video?.containerMimeType ?: audio?.containerMimeType) {
            "video/mp2t" -> "ts"
            "video/x-matroska", "audio/x-matroska" -> "mkv"
            "video/webm" -> "webm"
            "video/mp4", "audio/mp4" -> "mp4"
            else -> ""
        }
        facts = StreamFacts(
            width = size.width,
            height = size.height,
            videoCodec = video?.sampleMimeType ?: video?.codecs.orEmpty(),
            audioCodec = audio?.sampleMimeType ?: audio?.codecs.orEmpty(),
            streamBitrate = listOfNotNull(video?.bitrate, audio?.bitrate).filter { it > 0 }.sumOf { it.toLong() },
            measuredBitrate = DefaultBandwidthMeter.getSingletonInstance(context).bitrateEstimate,
            format = engine.format.ifEmpty { container },
        )
    }

    // ---- keys ------------------------------------------------------------------------------------

    /** Select with nothing else focused: try again, the banner, or pause. */
    fun onSelect() {
        when {
            upNext != null -> playNext()
            error != null -> retry()
            mode == "live" -> toggleBanner()
            else -> {
                togglePause()
                showBar(false)
            }
        }
    }

    /**
     * Keys the focused element didn't use, in the Roku player's order: the Up next card, the lists
     * over the picture, Back, Menu, the error, then live or movie keys. False lets the D-pad move
     * focus inside a list or along the bar's buttons.
     */
    fun onKey(key: KeyEvent): Boolean {
        if (closed) return true
        val repeat = key.isRepeat
        if (upNext != null) {
            when {
                repeat || key.isSelectKey -> {}
                key.isBackKey -> dismissUpNext()
                // Pausing in the credits keeps this episode: the card goes, playback pauses.
                key.isPlayKey -> {
                    dismissUpNext()
                    togglePause()
                }
                // Seeking keeps this episode too.
                key.isRewKey || key.isLeftKey -> {
                    dismissUpNext()
                    seekBy(-10)
                }
                key.isFwdKey || key.isRightKey -> {
                    dismissUpNext()
                    seekBy(10)
                }
            }
            return true
        }
        if (panel != PlayerPanel.NONE) {
            if (key.isUpKey || key.isDownKey) return false
            if (!repeat && (key.isBackKey || key.isLeftKey || key.isRightKey)) {
                closePanels()
                if (mode == "live") showBanner()
            }
            return true
        }
        if (key.isBackKey) {
            when {
                repeat -> {}
                infoVisible -> infoVisible = false
                mode != "live" && error == null && barVisible -> hideBar()
                else -> close()
            }
            return true
        }
        if (key.isMenuKey) {
            if (!repeat) openMenu()
            return true
        }
        if (error != null) {
            when {
                repeat -> {}
                key.isSelectKey || key.isPlayKey -> retry()
                key.isUpKey && kind == Kind.LIVE -> zap(PlayerLogic.ZAP_UP)
                key.isDownKey && kind == Kind.LIVE -> zap(PlayerLogic.ZAP_DOWN)
                key.isChannelUpKey && kind == Kind.LIVE -> zap(PlayerLogic.CHANNEL_UP)
                key.isChannelDownKey && kind == Kind.LIVE -> zap(PlayerLogic.CHANNEL_DOWN)
            }
            return true
        }
        if (mode == "live") {
            when {
                key.isUpKey -> zap(PlayerLogic.ZAP_UP)
                key.isDownKey -> zap(PlayerLogic.ZAP_DOWN)
                key.isChannelUpKey -> zap(PlayerLogic.CHANNEL_UP)
                key.isChannelDownKey -> zap(PlayerLogic.CHANNEL_DOWN)
                repeat -> {}
                key.isLeftKey -> openChannels()
                key.isRightKey -> openGuide()
                key.isLastChannelKey -> lastChannel()
                key.isPlayKey -> togglePause()
            }
            return true
        }
        return vodKey(key, repeat)
    }

    /** Keys for movies, episodes and catch-up while no list, card or error is up. */
    private fun vodKey(key: KeyEvent, repeat: Boolean): Boolean {
        if (barVisible && barButtons) {
            // Focus is on the bar's buttons: Left and Right walk them.
            showBar(true)
            when {
                key.isLeftKey || key.isRightKey -> return false
                key.isRewKey -> seekKey(-1, fast = true, repeat)
                key.isFwdKey -> seekKey(1, fast = true, repeat)
                repeat -> {}
                key.isUpKey -> hideBar()
                key.isPlayKey -> togglePause()
            }
            return true
        }
        when {
            key.isLeftKey -> seekKey(-1, fast = false, repeat)
            key.isRightKey -> seekKey(1, fast = false, repeat)
            key.isRewKey -> seekKey(-1, fast = true, repeat)
            key.isFwdKey -> seekKey(1, fast = true, repeat)
            repeat -> {}
            key.isDownKey -> if (mode == "catchup" && !barVisible) zap(PlayerLogic.ZAP_DOWN) else showBar(true)
            key.isUpKey -> if (mode == "catchup") zap(PlayerLogic.ZAP_UP) else showBar(true)
            key.isChannelUpKey -> if (mode == "catchup") zap(PlayerLogic.CHANNEL_UP)
            key.isChannelDownKey -> if (mode == "catchup") zap(PlayerLogic.CHANNEL_DOWN)
            key.isPlayKey -> {
                togglePause()
                showBar(false)
            }
        }
        return true
    }

    // ---- leaving and coming back -----------------------------------------------------------------

    /** Leaves the player: the result tells the screen below what to focus. Playback stops first. */
    fun close(search: String? = null) {
        if (closed) return
        val result = PlayerResult(item, index, search)
        shutdown()
        nav.closePlayer(result)
    }

    /** Saves, stops the stream and ends the relay session. Safe to call twice. */
    private fun shutdown() {
        if (closed) return
        // The channel watched last stays the Last channel target for the next time (not one of a
        // source that is gone).
        if (mode == "live" && store.source(sourceId) != null) rememberPrevious()
        release()
        closed = true
        cancelOverlayJob()
        listOf(zapJob, hideJob, barJob, seekJob, nowJob, guideJob, tickJob).forEach { it?.cancel() }
        // The resume point is queued for the store's writer, which finishes it on its own; the main
        // thread doesn't wait for the disk here.
    }

    /** Stops the stream and the relay session now, keeping where the title was. */
    private fun release() {
        // A seek not committed yet is dropped: committed later it would start the stream again.
        seekJob?.cancel()
        seekTarget = -1
        if (vod != null) saveVod()
        val at = posNow()
        resumeAt = at
        vod?.start = at
        work?.cancel()
        pingJob?.cancel()
        stallJob?.cancel()
        for (action in plan?.stop(at) ?: listOf(PlayerAction.StopPlayer)) {
            if (action is PlayerAction.RelayStop) stopRelay(action.sid) else perform(action)
        }
    }

    /** The app left the screen: the stream and the relay session are given back. */
    fun onStop() {
        if (closed || background) return
        background = true
        if (item == null) return
        zapJob?.cancel()
        release()
        store.flush()
    }

    /** The app is back: playback resumes where it was. */
    fun onStart() {
        if (!background) return
        background = false
        networkBy = SystemClock.elapsedRealtime() + 15_000
        // An error stays up, unless its title is locked: Try again would play it without the PIN.
        if (closed || item == null || (error != null && !pinNeeded(item))) return
        error = null
        paused = false
        // A stream that never played (the player opened while the app was away) shows its banner
        // or title now; the ones shown then have timed out.
        if (!everPlayed) {
            if (mode == "live") showBanner() else showTitle()
        }
        // Through the PIN as a fresh start would be; a pad still up is left to answer. The app
        // locked the session when it left, and Hide mode asks here too: a locked title left open in
        // the player doesn't play on without the PIN.
        if (pinNeeded(item)) {
            askPin()
            return
        }
        if (mode == "live") startStream() else requestStream(resumeAt)
    }

    private fun showTitle() {
        titleVisible = true
        hideJob?.cancel()
        hideJob = scope.launch {
            delay(PlayerLogic.HIDE_MS)
            titleVisible = false
        }
    }
}
