' PlayerView (owner: live): live, VOD and catch-up playback. See PlayerView.xml for the contract.
' Prefix pv_.
'
' One stream at a time: every start stops the Video node before asking the catalog for a new
' address, and zaps wait for a short quiet time (a burst of Up presses tunes only the channel it
' stops on). Stream addresses never reach a log; errors print the Video node's code only.

sub init()
    m.video = m.top.findNode("video")
    m.vodTitle = m.top.findNode("vodTitle")
    m.vodName = m.top.findNode("vodName")
    m.vodSub = m.top.findNode("vodSub")
    m.banner = m.top.findNode("banner")
    m.bLogo = m.top.findNode("bLogo")
    m.bHead = m.top.findNode("bHead")
    m.bNum = m.top.findNode("bNum")
    m.bName = m.top.findNode("bName")
    m.bTag = m.top.findNode("bTag")
    m.bTagBg = m.top.findNode("bTagBg")
    m.bTagText = m.top.findNode("bTagText")
    m.bMeta = m.top.findNode("bMeta")
    m.bClock = m.top.findNode("bClock")
    m.bSleep = m.top.findNode("bSleep")
    m.bNow = m.top.findNode("bNow")
    m.bNowTime = m.top.findNode("bNowTime")
    m.bBar = m.top.findNode("bBar")
    m.bNext = m.top.findNode("bNext")
    m.bHints = m.top.findNode("bHints")
    m.spinner = m.top.findNode("spinner")
    m.errorPanel = m.top.findNode("errorPanel")
    m.errTitle = m.top.findNode("errTitle")
    m.errMsg = m.top.findNode("errMsg")
    m.errHint = m.top.findNode("errHint")
    m.overlay = m.top.findNode("overlay")
    m.oTitle = m.top.findNode("oTitle")
    m.oSub = m.top.findNode("oSub")
    m.oList = m.top.findNode("oList")
    m.oHint = m.top.findNode("oHint")
    m.guide = m.top.findNode("guide")
    m.gTitle = m.top.findNode("gTitle")
    m.gSub = m.top.findNode("gSub")
    m.gList = m.top.findNode("gList")
    m.gMsg = m.top.findNode("gMsg")
    m.gSpinner = m.top.findNode("gSpinner")
    m.gHint = m.top.findNode("gHint")
    m.info = m.top.findNode("info")
    m.infoTitle = m.top.findNode("infoTitle")
    m.infoRows = m.top.findNode("infoRows")
    m.upNext = m.top.findNode("upNext")
    m.upLabel = m.top.findNode("upLabel")
    m.upTitle = m.top.findNode("upTitle")
    m.upCount = m.top.findNode("upCount")
    m.upPlay = m.top.findNode("upPlay")
    m.upHint = m.top.findNode("upHint")
    m.fade = m.top.findNode("fade")
    m.bannerTimer = m.top.findNode("bannerTimer")
    m.zapTimer = m.top.findNode("zapTimer")
    m.sleepTimer = m.top.findNode("sleepTimer")
    m.infoTimer = m.top.findNode("infoTimer")
    m.upNextTimer = m.top.findNode("upNextTimer")
    m.overlayTimer = m.top.findNode("overlayTimer")
    m.buildTimer = m.top.findNode("buildTimer")
    m.vodBar = m.top.findNode("vodBar")
    m.loadArt = m.top.findNode("loadArt")
    m.loadPoster = m.top.findNode("loadPoster")
    m.vbTitle = m.top.findNode("vbTitle")
    m.vbSub = m.top.findNode("vbSub")
    m.vbState = m.top.findNode("vbState")
    m.vbBar = m.top.findNode("vbBar")
    m.vbKnob = m.top.findNode("vbKnob")
    m.vbPos = m.top.findNode("vbPos")
    m.vbEnd = m.top.findNode("vbEnd")
    m.vbButtons = m.top.findNode("vbButtons")
    m.vbHint = m.top.findNode("vbHint")
    m.vbTimer = m.top.findNode("vbTimer")
    m.seekTimer = m.top.findNode("seekTimer")

    pv_fonts()
    pv_buildInfoRows()

    m.video.SetCertificatesFile("common:/certs/ca-bundle.crt")
    m.video.InitClientCertificates()
    m.video.notificationInterval = 1
    m.video.observeField("state", "pv_onState")
    m.video.observeField("position", "pv_onPosition")
    m.oList.observeField("itemSelected", "pv_onOverlaySelected")
    m.oList.observeField("itemFocused", "pv_onOverlayFocused")
    m.gList.observeField("itemSelected", "pv_onGuideSelected")
    m.gList.observeField("itemFocused", "pv_onGuideFocused")
    m.upPlay.observeField("selected", "pv_playNext")
    m.bannerTimer.observeField("fire", "pv_hideBanner")
    m.zapTimer.observeField("fire", "pv_startStream")
    m.sleepTimer.observeField("fire", "pv_onSleepTick")
    m.infoTimer.observeField("fire", "pv_updateInfo")
    m.upNextTimer.observeField("fire", "pv_onUpNextTick")
    m.overlayTimer.observeField("fire", "pv_askOverlayGuide")
    m.buildTimer.observeField("fire", "pv_buildOverlayMore")
    m.vbTimer.observeField("fire", "pv_vbAutoHide")
    m.bufTimer = m.top.createChild("Timer")
    m.bufTimer.duration = 2
    m.bufTimer.repeat = true
    m.bufTimer.observeField("fire", "pv_logBuffering")
    m.audioTimer = m.top.createChild("Timer")
    m.audioTimer.duration = 3
    m.audioTimer.observeField("fire", "pv_checkAudio")
    m.seekTimer.observeField("fire", "pv_seekCommit")
    m.relayPingTimer = m.top.findNode("relayPingTimer")
    m.relayPingTimer.observeField("fire", "pv_relayPing")
    pv_vbBuildButtons()

    m.req = invalid
    m.mode = ""
    m.kind = ""
    m.sourceId = ""
    m.list = []
    m.index = 0
    m.item = invalid
    m.ref = ""
    m.format = ""
    m.retried = false
    m.reqs = { stream: "", nowNext: "", guide: "", overlay: "" }
    m.prevEntry = invalid
    m.nowCache = {}
    m.recorded = ""
    m.sleepEnds = 0
    m.sleepWarned = false
    m.vod = invalid
    m.overlayBuild = invalid
    m.overlayBuilt = 0
    m.overlayList = invalid
    m.guideItems = []
    m.errorShown = false
    m.use24h = false
    m.prevPending = false
    m.playingRef = ""
    m.tunedRef = ""
    m.playingItem = invalid
    m.overlayJump = false
    m.overlayById = {}
    m.seekTarget = -1
    m.vbFocus = 0
    m.pre = invalid
    m.tClock = CreateObject("roTimespan")
    m.tSeen = {}
    ' Relay (see the relay section): m.rl is the relayed title's session, invalid when the title
    ' plays direct. m.relayCompat holds the refs compat mode worked for, this app session.
    m.rl = invalid
    m.relayOff = false
    m.relayCompat = {}
    m.bufClock = CreateObject("roTimespan")
    m.lastState = ""
end sub

sub pv_fonts()
    th_font(m.vodName, "headline", true)
    th_font(m.vodSub, "body", false)
    th_font(m.bNum, "headline", true)
    th_font(m.bName, "headline", true)
    th_font(m.bTagText, "caption", true)
    th_font(m.bMeta, "caption", false)
    th_font(m.bClock, "title", true)
    th_font(m.bSleep, "caption", true)
    th_font(m.bNow, "title", true)
    th_font(m.bNowTime, "caption", false)
    th_font(m.bNext, "body", false)
    th_font(m.bHints, "caption", false)
    th_font(m.errTitle, "headline", true)
    th_font(m.errMsg, "body", false)
    th_font(m.errHint, "caption", true)
    th_font(m.oTitle, "title", true)
    th_font(m.oSub, "caption", false)
    th_font(m.oHint, "caption", false)
    th_font(m.gTitle, "title", true)
    th_font(m.gSub, "caption", false)
    th_font(m.gMsg, "body", false)
    th_font(m.gHint, "caption", false)
    th_font(m.infoTitle, "title", true)
    th_font(m.upLabel, "caption", true)
    th_font(m.upTitle, "title", true)
    th_font(m.upCount, "body", false)
    th_font(m.upHint, "caption", false)
    th_font(m.vbTitle, "headline", true)
    th_font(m.vbSub, "body", false)
    th_font(m.vbState, "title", true)
    th_font(m.vbPos, "body", true)
    th_font(m.vbEnd, "body", false)
    th_font(m.vbHint, "caption", false)
end sub

' Colours follow the accent, so they are applied at every start.
sub pv_paint()
    c = th_colors()
    m.top.findNode("vodScrim").color = c.scrim
    m.vodName.color = c.fg
    m.vodSub.color = c.fgMuted
    m.top.findNode("bannerScrim").color = c.scrim
    m.bNum.color = c.accent
    m.bName.color = c.fg
    m.bTagBg.color = c.live
    m.bTagText.color = c.white
    m.bMeta.color = c.fgMuted
    m.bClock.color = c.fg
    m.bSleep.color = c.accent
    m.bNow.color = c.fg
    m.bNowTime.color = c.fgMuted
    m.bNext.color = c.fgMuted
    m.bHints.color = c.fgSubtle
    m.top.findNode("errBg").blendColor = c.surface2
    m.top.findNode("errIcon").blendColor = c.danger
    m.errTitle.color = c.fg
    m.errMsg.color = c.fgMuted
    m.errHint.color = c.accent
    m.top.findNode("overlayBg").color = "0x121A29F2"
    m.oTitle.color = c.fg
    m.oSub.color = c.fgSubtle
    m.oHint.color = c.fgSubtle
    m.top.findNode("guideBg").color = "0x121A29F2"
    m.gTitle.color = c.fg
    m.gSub.color = c.fgSubtle
    m.gMsg.color = c.fgMuted
    m.gHint.color = c.accent
    m.top.findNode("infoBg").blendColor = c.surface2
    m.infoTitle.color = c.fg
    m.top.findNode("upBg").blendColor = c.surface2
    m.upLabel.color = c.accent
    m.upTitle.color = c.fg
    m.upCount.color = c.fgMuted
    m.upHint.color = c.fgSubtle
    m.top.findNode("vbScrim").color = c.scrim
    m.vbTitle.color = c.fg
    m.vbSub.color = c.fgMuted
    m.vbState.color = c.accent
    m.vbKnob.color = c.accent
    m.vbPos.color = c.fg
    m.vbEnd.color = c.fgMuted
    m.vbHint.color = c.fgSubtle
    for i = 0 to m.infoRows.getChildCount() - 1
        row = m.infoRows.getChild(i)
        row.getChild(0).color = c.fgSubtle
        row.getChild(1).color = c.fg
    end for
end sub

' ---- interface ---------------------------------------------------------------------------------

sub play(request as object)
    m.tClock.Mark()
    m.tSeen = {}
    m.audioRetried = false
    m.stallAsked = false
    m.searchAfter = ""
    if m.pre <> invalid and u_str(request.mode) <> "vod" then cancelPreload()
    pv_paint()
    m.use24h = u_str(st_getSetting("timeFormat")) = "24h"
    pv_closePanels()
    pv_hideError()
    m.upNext.visible = false
    m.upNextTimer.control = "stop"
    if m.vod <> invalid then pv_saveVod(true)
    ' The old title's relay session ends before anything else asks the catalog for a stream.
    pv_relayEnd()
    m.rl = invalid
    m.relayOff = false

    mode = u_str(request.mode)
    if mode = "" then mode = "live"
    list = u_arr(request.list)
    item = u_aa(request.item)
    index = u_num(request.index)
    if list.Count() = 0 then list = [item]
    if index < 0 or index >= list.Count() or u_text(list[index].id) <> u_text(item.id) then
        ' The index should point at the item; find it, or play the item on its own.
        index = live_indexOfId(list, u_text(item.id))
        if index < 0 then
            list = [item]
            index = 0
        end if
    end if

    ' Leaving one live channel for another (from any screen) makes it the last channel.
    if m.mode = "live" and m.item <> invalid and mode = "live" then pv_rememberPrevious()

    m.req = request
    m.mode = mode
    m.sourceId = u_text(request.sourceId)
    m.list = list
    m.index = index
    m.item = item
    m.kind = live_requestKind(request)
    m.vod = invalid
    m.overlayList = invalid
    m.top.result = { item: item, index: index }

    if mode = "live" then
        m.video.enableUI = false
        m.top.setFocus(true)
        pv_tune(index, true)
    else
        pv_startVod()
    end if
end sub

' Named stopPlayback because `stop` is a BrightScript reserved word (the STOP statement). The
' player also calls it itself before it closes, so it doesn't depend on MainScene calling it.
sub stopPlayback()
    if m.mode = "" and m.item = invalid then return
    ' The channel watched last stays the Replay target for the next time the player opens.
    if m.mode = "live" then pv_rememberPrevious()
    for each name in ["stream", "nowNext", "guide", "overlay"]
        pv_cancel(name)
    end for
    for each t in [m.bannerTimer, m.zapTimer, m.infoTimer, m.upNextTimer, m.overlayTimer, m.buildTimer, m.vbTimer, m.seekTimer, m.bufTimer, m.audioTimer]
        t.control = "stop"
    end for
    if m.vod <> invalid then pv_saveVod(true)
    pv_relayEnd()
    m.rl = invalid
    m.relayOff = false
    if m.recorded <> "" then st_flush()
    m.video.control = "stop"
    m.video.content = invalid
    m.pre = invalid
    m.loadArt.visible = false
    pv_sleepClear()
    pv_closePanels()
    pv_hideError()
    m.banner.visible = false
    m.vodTitle.visible = false
    m.vodBar.visible = false
    m.seekTarget = -1
    m.upNext.visible = false
    m.info.visible = false
    m.spinner.active = false
    m.mode = ""
    m.item = invalid
    m.vod = invalid
    m.overlayBuild = invalid
    m.overlayList = invalid
    ' The overlay's rows go too: a long list's nodes shouldn't outlive playback.
    m.oList.content = invalid
    m.overlayById = {}
    m.recorded = ""
    m.playingRef = ""
    m.tunedRef = ""
    m.playingItem = invalid
    m.prevPending = false
    m.top.state = "idle"
end sub

sub pv_cancel(name as string)
    id = m.reqs[name]
    if id <> "" then
        if name = "nowNext" or name = "guide" or name = "overlay" then
            epg_cancel(id)
        else
            cat_cancel(id)
        end if
    end if
    m.reqs[name] = ""
end sub

' Leaves the player: { item, index } tells the screen below what to focus. Playback stops here,
' before MainScene shows the screen below.
sub pv_close()
    m.top.result = { item: m.item, index: m.index, search: u_str(m.searchAfter) }
    stopPlayback()
    m.top.close = true
end sub

' ---- live: tuning and zapping --------------------------------------------------------------------

sub pv_rememberPrevious()
    if m.item = invalid then return
    m.prevEntry = { sourceId: m.sourceId, list: m.list, index: m.index, item: m.item, groupName: u_str(m.req.groupName), groupIndex: m.req.groupIndex }
end sub

' Shows the channel at `index` at once; its stream starts now (immediate) or after the zap pause.
sub pv_tune(index as integer, immediate as boolean)
    m.index = index
    m.item = m.list[index]
    m.ref = mdl_ref(m.sourceId, "live", u_text(m.item.id))
    m.top.result = { item: m.item, index: m.index }
    pv_hideError()
    pv_showBanner()
    pv_askNowNext()
    m.zapTimer.control = "stop"
    if immediate then
        pv_startStream()
    else
        m.zapTimer.control = "start"
    end if
end sub

sub pv_zap(stepBy as integer)
    if m.list.Count() < 2 then
        pv_showBanner()
        return
    end if
    if m.mode <> "live" then
        ' A zap from catch-up goes back to live TV.
        m.mode = "live"
        m.video.enableUI = false
        m.top.setFocus(true)
    end if
    m.prevPending = true
    pv_tune(u_zapIndex(m.index, stepBy, m.list.Count()), false)
end sub

' Replay: back to the channel watched before this one.
sub pv_lastChannel()
    p = m.prevEntry
    if p = invalid or (p.sourceId = m.sourceId and u_text(p.item.id) = u_text(m.item.id)) then
        nav_toast(live_t("player.noLastChannel"), "info")
        return
    end if
    pv_rememberPrevious()
    m.sourceId = p.sourceId
    m.list = p.list
    m.req = u_merge(m.req, { sourceId: p.sourceId, groupName: p.groupName, groupIndex: p.groupIndex })
    idx = p.index
    if idx < 0 or idx >= m.list.Count() or u_text(m.list[idx].id) <> u_text(p.item.id) then
        idx = live_indexOfId(m.list, u_text(p.item.id))
        if idx < 0 then
            m.list = [p.item]
            idx = 0
        end if
    end if
    m.overlayList = invalid
    m.mode = "live"
    m.video.enableUI = false
    m.top.setFocus(true)
    pv_tune(idx, true)
end sub

' Starts the stream of the current item (after the zap pause, or at once), behind the PIN.
sub pv_startStream()
    m.zapTimer.control = "stop"
    if m.item = invalid then return
    ' A channel tuned after a zap burst becomes "the one before" for Replay.
    if m.prevPending and m.playingRef <> "" and m.playingRef <> m.ref and m.playingItem <> invalid then
        m.prevEntry = { sourceId: m.sourceId, list: m.list, index: live_indexOfId(m.list, u_text(m.playingItem.id)), item: m.playingItem, groupName: u_str(m.req.groupName), groupIndex: m.req.groupIndex }
    end if
    m.prevPending = false
    if par_needsPin(m.ref, pv_groupName()) then
        pv_askPin()
        return
    end if
    m.retried = false
    pv_requestStream()
end sub

sub pv_requestStream()
    if pv_relayOn() then
        start = 0
        if m.vod <> invalid then start = m.vod.start
        pv_relayRequest(start, live_relayMode(m.relayCompat, m.ref))
        return
    end if
    pv_relayEnd()
    m.rl = invalid
    m.tunedRef = m.ref
    pv_cancel("stream")
    m.video.control = "stop"
    m.video.content = invalid
    m.top.state = "loading"
    m.spinner.text = live_f("player.loading", { name: live_itemName(m.item) })
    m.spinner.active = true
    args = { sourceId: m.sourceId, kind: m.kind, item: m.item }
    if m.mode = "catchup" then
        span = pv_catchupSpan()
        args.start = span.start
        args.duration = span.duration
    end if
    m.reqs.stream = cat_send("streamUrl", args, m.top, "onStreamUrl")
end sub

' The catch-up window: the request's start/duration, else its programme's.
function pv_catchupSpan() as object
    start = u_num(m.req.start)
    duration = u_num(m.req.duration)
    p = u_aa(m.req.programme)
    if start <= 0 then start = u_num(p.start)
    if duration <= 0 then duration = u_num(p.stop) - u_num(p.start)
    if duration < 0 then duration = 0
    return { start: start, duration: duration }
end function

sub onStreamUrl(res as object)
    if res.reqId <> m.reqs.stream then return
    m.reqs.stream = ""
    if m.mode = "live" and m.tunedRef <> m.ref then
        pv_relayEnd()
        return
    end if
    if m.rl <> invalid and m.rl.reqId <> "" and res.reqId = m.rl.reqId then
        pv_onRelayStream(res)
        return
    end if
    print "PlayerView: address after "; m.tClock.TotalMilliseconds(); " ms"
    if not res.ok or type(res.data) <> "roAssociativeArray" then
        pv_showError(str_errorOf(res.error))
        return
    end if
    data = res.data
    format = live_formatOf(data)
    if format = "" then
        pv_showError(live_streamErrorText("unsupported"))
        return
    end if
    m.format = format
    start = 0
    if m.vod <> invalid then start = m.vod.start
    m.video.content = pv_makeContent(data, format, pv_requestTitle(m.req, m.item), m.mode = "live", start)
    m.video.control = "play"
    if m.mode <> "live" then pv_takeFocus(m.top)
end sub

' The Video node's content for a stream address.
function pv_makeContent(data as object, format as string, title as string, isLive as boolean, start as integer) as object
    content = CreateObject("roSGNode", "ContentNode")
    content.url = u_str(data.url)
    content.streamFormat = format
    content.title = title
    content.live = isLive
    headers = live_httpHeaders(data.headers)
    if headers.Count() > 0 then content.HttpHeaders = headers
    if start > 0 then content.PlayStart = start
    return content
end function

function pv_requestTitle(req as object, item as object) as string
    title = u_str(req.title)
    if title = "" then title = live_itemName(item)
    return title
end function

' ---- preload (details pages) ---------------------------------------------------------------------

function pv_preKey(req as object) as string
    item = u_aa(req.item)
    return u_text(req.sourceId) + "|" + u_text(item.id) + "|" + u_text(item.ext) + "|" + u_num(req.startPosition).ToStr()
end function

' Called while the player is closed: fetch the address and prebuffer (see PlayerView.xml). Titles
' of the relay's source never preload: a prebuffered provider stream would hold the connection
' the relay needs.
sub preload(request as object)
    if m.item <> invalid or u_str(request.mode) <> "vod" then return
    if live_relayApplies(m.global.relay, u_text(request.sourceId), "vod", live_requestKind(request)) then
        cancelPreload()
        return
    end if
    key = pv_preKey(request)
    if m.pre <> invalid and m.pre.key = key then return
    cancelPreload()
    item = u_aa(request.item)
    kind = live_requestKind(request)
    start = live_resumeFrom(request.startPosition, st_position(mdl_ref(u_text(request.sourceId), kind, u_text(item.id))))
    m.pre = { key: key, ready: false, reqId: "", format: "", request: request, start: start }
    m.pre.reqId = cat_send("streamUrl", { sourceId: u_text(request.sourceId), kind: kind, item: item }, m.top, "onPreloadUrl")
end sub

sub onPreloadUrl(res as object)
    if m.pre = invalid or res.reqId <> m.pre.reqId or m.item <> invalid then return
    m.pre.reqId = ""
    format = ""
    if res.ok and type(res.data) = "roAssociativeArray" then format = live_formatOf(res.data)
    if format = "" then
        m.pre = invalid
        return
    end if
    m.pre.format = format
    m.video.enableUI = false
    m.video.content = pv_makeContent(res.data, format, pv_requestTitle(m.pre.request, u_aa(m.pre.request.item)), false, m.pre.start)
    m.video.control = "prebuffer"
    m.pre.ready = true
    print "PlayerView: preloading a title"
end sub

sub cancelPreload()
    if m.pre = invalid then return
    if m.pre.reqId <> "" then cat_cancel(m.pre.reqId)
    if m.item = invalid then
        m.video.control = "stop"
        m.video.content = invalid
    end if
    m.pre = invalid
end sub

' play() for the title being preloaded: starts the prebuffered stream. false when there is none
' (any other preload is dropped).
function pv_usePreload() as boolean
    pre = m.pre
    if pre = invalid then return false
    if not pre.ready or pre.key <> pv_preKey(m.req) then
        cancelPreload()
        return false
    end if
    m.pre = invalid
    m.format = pre.format
    m.top.state = "loading"
    m.spinner.text = live_f("player.loading", { name: live_itemName(m.item) })
    m.spinner.active = true
    m.video.control = "play"
    print "PlayerView: starting a preloaded title"
    return true
end function

sub pv_onState()
    state = m.video.state
    if m.item = invalid then
        ' A preload that fails is dropped; play() then asks for a fresh address.
        if m.pre <> invalid and state = "error" then m.pre = invalid
        return
    end if
    if not m.tSeen.DoesExist(state) then
        m.tSeen[state] = true
        print "PlayerView: "; state; " after "; m.tClock.TotalMilliseconds(); " ms"
    end if
    ' While a title loads, the debug console gets the buffer fill and the measured bandwidth every
    ' 2 s (never the address), to tell a slow provider from a slow start.
    if state = "buffering" then
        if m.lastState <> "buffering" then m.bufClock.Mark()
        m.bufTimer.control = "start"
    else
        m.bufTimer.control = "stop"
    end if
    m.lastState = state
    if state = "playing" or state = "error" then m.loadArt.visible = false
    if state = "playing" and not m.tSeen.DoesExist("audioLogged") then
        m.tSeen.audioLogged = true
        pv_logAudio()
        if m.mode = "vod" then m.audioTimer.control = "start"
    end if
    if state = "buffering" then
        m.top.state = "loading"
        m.spinner.active = true
        status = m.video.bufferingStatus
        if type(status) = "roAssociativeArray" and u_num(status.percentage) > 0 then
            m.spinner.text = live_f("player.buffering", { percent: u_num(status.percentage) })
        end if
    else if state = "playing" then
        m.top.state = "playing"
        m.spinner.active = false
        if m.rl = invalid then m.retried = false
        m.playingRef = m.ref
        m.playingItem = m.item
        if m.mode = "live" then
            pv_recordHistory()
            if m.banner.visible then pv_showBanner()
        else if m.vod <> invalid then
            m.vod.duration = pv_duration()
        end if
        if m.rl <> invalid then
            m.rl.loading = false
            if m.rl.mode = "compat" and m.rl.compatTried then m.relayCompat[m.ref] = true
        end if
        if m.mode <> "live" and m.vodBar.visible then pv_vbUpdate()
    else if state = "paused" then
        m.top.state = "paused"
        m.spinner.active = false
        if m.mode = "live" then
            pv_showBanner()
        else
            pv_vbShow(pv_vbHasFocus())
        end if
    else if state = "error" then
        pv_onVideoError()
    else if state = "finished" then
        if m.rl <> invalid and live_relayEndedEarly(pv_currentPosition(), pv_duration()) then
            ' The relay's stream ended before the movie did: the relay stopped, so start it again.
            print "PlayerView: relay stream ended early"
            pv_onVideoError()
        else if m.mode = "vod" then
            pv_vodFinished()
        else if m.mode = "catchup" then
            pv_close()
        else
            ' A live stream that ends is an error by another name: retry once.
            pv_onVideoError()
        end if
    end if
end sub

sub pv_onVideoError()
    code = live_streamError(m.video.errorCode, u_str(m.video.errorMsg) + " " + u_str(m.video.errorStr), m.format)
    print "PlayerView: stream error "; m.video.errorCode; " ("; code; ")"
    if pv_canRelayLive() and code <> "auth" and code <> "refused" and code <> "limit" and code <> "notFound" and code <> "drm" then
        pv_relayRequest(0, "live")
        return
    end if
    if m.mode = "live" and m.tunedRef <> m.ref then return
    if m.rl <> invalid then
        ' Relayed: one automatic compat attempt, then one restart in the same mode, both from
        ' where the movie was.
        at = pv_currentPosition()
        if m.vod <> invalid then m.vod.start = at
        if pv_relayCanCompat() and code <> "auth" and code <> "refused" and code <> "notFound" and code <> "limit" then
            pv_relayCompatFrom(at)
            return
        end if
        if not m.retried then
            m.retried = true
            pv_relayRequest(at, m.rl.mode)
            m.spinner.text = live_t("player.retrying")
            return
        end if
        pv_showError(live_streamErrorText(code))
        return
    end if
    if not m.retried and code <> "tsFormat" and code <> "unsupported" and code <> "drm" then
        ' One retry with a fresh address (they can expire), then the message.
        m.retried = true
        m.spinner.text = live_t("player.retrying")
        if m.vod <> invalid then m.vod.start = pv_currentPosition()
        pv_cancel("stream")
        m.video.control = "stop"
        m.video.content = invalid
        m.spinner.active = true
        m.reqs.stream = cat_send("streamUrl", pv_streamArgs(), m.top, "onStreamUrl")
        return
    end if
    pv_showError(live_streamErrorText(code))
end sub

function pv_streamArgs() as object
    args = { sourceId: m.sourceId, kind: m.kind, item: m.item }
    if m.mode = "catchup" then
        span = pv_catchupSpan()
        args.start = span.start
        args.duration = span.duration
    end if
    return args
end function

sub pv_showError(text as string)
    if m.vod <> invalid then
        pv_saveVod(true)
        at = pv_currentPosition()
        if at > 0 then m.vod.start = at
    end if
    ' Nothing plays while the error shows, so the relay session ends (Try again starts a new one).
    pv_relayEnd()
    m.video.control = "stop"
    m.video.content = invalid
    m.spinner.active = false
    m.top.state = "error"
    m.errTitle.text = live_f("player.errorTitle", { name: live_itemName(m.item) })
    m.errMsg.text = text
    if m.mode = "live" then
        m.errHint.text = live_t("player.errorHintLive")
    else
        m.errHint.text = live_t("player.errorHintVod")
    end if
    m.errorPanel.visible = true
    m.errorShown = true
    m.upNext.visible = false
    m.upNextTimer.control = "stop"
    pv_takeFocus(m.top)
    if m.mode = "live" then pv_showBanner()
end sub

' Focus for something that happened on its own (an error, the next episode, a stream that
' started). A menu left open over the player would stay on screen without focus while MainScene
' swallows every key, so open dialogs close first.
sub pv_takeFocus(node as object)
    if not m.top.isInFocusChain() then
        scene = m.top.getScene()
        if scene <> invalid then scene.callFunc("closeDialogs")
    end if
    node.setFocus(true)
end sub

sub pv_hideError()
    m.errorPanel.visible = false
    m.errorShown = false
end sub

sub pv_retry()
    pv_hideError()
    m.retried = false
    if m.mode = "live" then
        pv_startStream()
    else
        m.vod = pv_newVodState(m.vod)
        ' Try again asks the relay again, even after it was offline.
        m.relayOff = false
        pv_requestStream()
    end if
end sub

' The current item's group name, for parental locks: its own (Favorites and Recently watched
' lists carry one per channel), else the request's.
function pv_groupName() as string
    if m.item <> invalid then
        own = u_str(m.item.groupName)
        if own <> "" then return own
    end if
    return u_str(m.req.groupName)
end function

' The channel goes into Recently watched once it plays, with the group it came from as a hint.
sub pv_recordHistory()
    if m.recorded = m.ref then return
    m.recorded = m.ref
    entry = { r: m.ref, n: live_itemName(m.item) }
    gi = -1
    if m.item.groupIndex <> invalid then
        gi = u_num(m.item.groupIndex)
    else if m.req.groupIndex <> invalid then
        gi = u_num(m.req.groupIndex)
    end if
    if gi >= 0 then entry.g = gi
    ' No flush per zap: stopPlayback flushes once.
    st_listPut("history", entry, false)
end sub

' ---- PIN ---------------------------------------------------------------------------------------

sub pv_askPin()
    dlg = CreateObject("roSGNode", "PinDialog")
    dlg.title = live_t("pin.title")
    dlg.message = [live_f("pin.channel", { name: live_itemName(m.item) })]
    dlg.context = { ref: m.ref }
    dlg.observeField("submitted", "pv_onPinSubmitted")
    dlg.observeField("canceled", "pv_onPinCanceled")
    m.spinner.active = false
    nav_showDialog(dlg)
end sub

sub pv_onPinSubmitted(event as object)
    ctx = u_aa(event.getRoSGNode().context)
    if u_str(ctx.ref) <> m.ref then return
    if par_checkPin(event.getData()) then
        m.retried = false
        pv_requestStream()
    else
        nav_toast(live_t("toast.wrongPin"), "error")
        pv_pinRefused()
    end if
end sub

sub pv_onPinCanceled(event as object)
    ctx = u_aa(event.getRoSGNode().context)
    if u_str(ctx.ref) <> m.ref then return
    pv_pinRefused()
end sub

' No PIN: back to the channel that was playing, or out of the player when nothing was.
sub pv_pinRefused()
    if m.playingItem <> invalid and m.playingRef <> m.ref and m.mode = "live" then
        idx = live_indexOfId(m.list, u_text(m.playingItem.id))
        if idx >= 0 then
            m.index = idx
            m.item = m.list[idx]
            m.ref = m.playingRef
            m.top.result = { item: m.item, index: m.index }
            pv_showBanner()
            return
        end if
    end if
    if m.video.state <> "playing" and m.video.state <> "paused" then pv_close()
end sub

' ---- banner (live) -----------------------------------------------------------------------------

sub pv_showBanner()
    if m.mode <> "live" or m.item = invalid then return
    pv_updateBanner()
    m.banner.visible = true
    m.bannerTimer.control = "stop"
    if m.video.state <> "paused" and not m.errorShown then m.bannerTimer.control = "start"
end sub

sub pv_hideBanner()
    m.vodTitle.visible = false
    if m.video.state = "paused" or m.errorShown then return
    m.banner.visible = false
end sub

sub pv_toggleBanner()
    if m.banner.visible then
        m.bannerTimer.control = "stop"
        m.banner.visible = false
    else
        pv_showBanner()
    end if
end sub

sub pv_updateBanner()
    if m.item = invalid then return
    item = m.item
    nowSec = u_nowSec()
    num = u_num(item.num)
    m.bNum.text = ""
    if num > 0 then m.bNum.text = num.ToStr()
    m.bNum.visible = num > 0
    m.bName.text = u_truncate(live_itemName(item), 48)
    m.bLogo.name = live_itemName(item)
    m.bLogo.uri = u_text(item.logo)
    if m.mode = "catchup" then
        m.bTagText.text = live_t("player.catchup")
    else if m.video.state = "paused" then
        m.bTagText.text = live_t("player.paused")
    else
        m.bTagText.text = live_t("player.live")
    end if
    w = m.bTagText.boundingRect().width + 28
    if w < 96 then w = 96
    m.bTagBg.width = w
    m.bTagText.width = w

    parts = []
    gname = u_str(m.req.groupName)
    if gname = "" then gname = u_str(m.req.subtitle)
    if gname <> "" then parts.Push(gname)
    q = mdl_qualityLabel(u_str(item.quality))
    if q <> "" then parts.Push(q)
    if u_bool(item.archive) then parts.Push(live_t("live.archive"))
    if st_isFavorite(m.ref) then parts.Push(live_t("live.favorites"))
    if m.list.Count() > 1 then parts.Push((m.index + 1).ToStr() + " / " + m.list.Count().ToStr())
    m.bMeta.text = u_join(parts, "  ·  ")
    m.bClock.text = u_clockText(nowSec, m.use24h)
    m.bSleep.text = ""
    if m.sleepEnds > 0 then m.bSleep.text = live_f("player.sleepOn", { left: live_sleepLeftText(m.sleepEnds - nowSec) })

    entry = m.nowCache.Lookup(u_text(item.id))
    now = live_cachedNow(entry, nowSec)
    nxt = live_cachedNext(entry, nowSec)
    if m.mode = "catchup" then
        p = u_aa(m.req.programme)
        m.bNow.text = u_str(m.req.title)
        m.bNowTime.text = live_timeRange(p, m.use24h)
        m.bBar.visible = false
        m.bNext.text = ""
    else if now <> invalid then
        m.bNow.text = u_text(now.title)
        t = live_timeRange(now, m.use24h)
        leftText = live_leftText(now, nowSec)
        if leftText <> "" then t = t + "  ·  " + leftText
        m.bNowTime.text = t
        m.bBar.progress = live_progressOf(now, nowSec)
        m.bBar.visible = true
        if nxt <> invalid then
            m.bNext.text = live_f("live.next", { title: live_f("live.nextAt", { time: u_clockText(u_num(nxt.start), m.use24h), title: u_text(nxt.title) }) })
        else
            m.bNext.text = ""
        end if
    else
        m.bNow.text = live_t("live.noGuide")
        m.bNowTime.text = ""
        m.bBar.visible = false
        m.bNext.text = ""
    end if
    m.bHints.text = live_t("player.hintsLive")
end sub

' Now/next of the current channel for the banner (cached for 10 minutes or until it ends).
sub pv_askNowNext()
    if m.item = invalid then return
    nowSec = u_nowSec()
    stale = live_staleChannels([m.item], 0, 0, m.nowCache, nowSec, 600)
    if stale.Count() = 0 then return
    pv_cancel("nowNext")
    m.nowCache[u_text(m.item.id)] = { at: nowSec, now: invalid, next: invalid }
    m.reqs.nowNext = epg_send("nowNext", { sourceId: m.sourceId, channels: stale }, m.top, "onNowNext")
end sub

' Answers to the banner's and the channel overlay's now/next requests.
sub onNowNext(res as object)
    if res.reqId = m.reqs.nowNext then
        m.reqs.nowNext = ""
    else if res.reqId = m.reqs.overlay then
        m.reqs.overlay = ""
    else
        return
    end if
    if not res.ok or type(res.data) <> "roAssociativeArray" then return
    nowSec = u_nowSec()
    for each id in res.data
        v = res.data[id]
        if type(v) = "roAssociativeArray" then
            entry = { at: nowSec, now: v.Lookup("now"), next: v.Lookup("next") }
            if type(entry.now) <> "roAssociativeArray" then entry.now = invalid
            if type(entry.next) <> "roAssociativeArray" then entry.next = invalid
            m.nowCache[id] = entry
            pv_paintOverlayRow(id, entry, nowSec)
        end if
    end for
    if m.banner.visible then pv_updateBanner()
end sub

' ---- channel overlay (Left) ---------------------------------------------------------------------

sub pv_openOverlay()
    pv_closePanels()
    m.bannerTimer.control = "stop"
    m.banner.visible = false
    m.oTitle.text = live_t("player.channelsTitle")
    gname = u_str(m.req.groupName)
    if gname = "" then gname = u_str(m.req.subtitle)
    subText = live_f("live.channelCount", { count: m.list.Count() })
    if gname <> "" then subText = gname + "  ·  " + subText
    m.oSub.text = subText
    m.oHint.text = str_t("hint.ok") + " " + live_t("live.hintFull") + "   " + str_t("hint.back") + " " + str_t("hint.close")
    if m.overlayList = invalid or not m.overlayList.isSameNode(m.oList.content) then pv_buildOverlay()
    pv_markOverlayPlaying()
    m.overlay.visible = true
    m.oList.setFocus(true)
    pv_jumpOverlay()
    m.overlayTimer.control = "start"
end sub

' The overlay rows: the first ones now, the rest in chunks.
sub pv_buildOverlay()
    m.buildTimer.control = "stop"
    root = CreateObject("roSGNode", "ContentNode")
    favs = {}
    for each e in live_sourceEntries(st_list("favorites"), m.sourceId, "live")
        favs[e.r] = true
    end for
    m.overlayBuild = { root: root, favs: favs, nowSec: u_nowSec() }
    m.overlayBuilt = 0
    m.overlayById = {}
    for i = 0 to m.list.Count() - 1
        m.overlayById[u_text(m.list[i].id)] = i
    end for
    pv_buildOverlayRows(150)
    m.oList.content = root
    m.overlayList = root
    if m.overlayBuilt < m.list.Count() then m.buildTimer.control = "start"
end sub

sub pv_buildOverlayMore()
    if m.overlayBuild = invalid then
        m.buildTimer.control = "stop"
        return
    end if
    pv_buildOverlayRows(300)
    if m.overlayBuilt >= m.list.Count() then m.buildTimer.control = "stop"
    if m.overlayJump and m.overlay.visible then pv_jumpOverlay()
end sub

sub pv_buildOverlayRows(n as integer)
    b = m.overlayBuild
    last = m.overlayBuilt + n - 1
    if last >= m.list.Count() then last = m.list.Count() - 1
    for i = m.overlayBuilt to last
        item = m.list[i]
        ref = mdl_ref(m.sourceId, "live", u_text(item.id))
        f = live_rowFields(item, { fav: b.favs.DoesExist(ref), playing: i = m.index }, live_cachedNow(m.nowCache.Lookup(u_text(item.id)), b.nowSec), b.nowSec)
        node = b.root.createChild("ContentNode")
        node.setFields({ title: f.title, HDPosterUrl: f.HDPosterUrl, description: f.description })
        node.addFields({ num: f.num, nowProgress: f.nowProgress, quality: f.quality, archive: f.archive, fav: f.fav, locked: false, playing: f.playing })
    end for
    m.overlayBuilt = last + 1
end sub

' Focuses the playing channel in the overlay; in a long list that chunk may still be building.
sub pv_jumpOverlay()
    if m.index < m.overlayBuilt then
        m.oList.jumpToItem = m.index
        m.overlayJump = false
    else
        m.overlayJump = true
    end if
end sub

sub pv_markOverlayPlaying()
    root = m.oList.content
    if root = invalid then return
    for i = 0 to m.overlayBuilt - 1
        node = root.getChild(i)
        if node = invalid then exit for
        on = i = m.index
        if node.playing <> on then node.playing = on
    end for
end sub

sub pv_paintOverlayRow(id as string, entry as object, nowSec as integer)
    if m.overlayById = invalid or m.oList.content = invalid then return
    idx = m.overlayById.Lookup(id)
    if idx = invalid or idx >= m.overlayBuilt then return
    node = m.oList.content.getChild(idx)
    if node = invalid then return
    now = live_cachedNow(entry, nowSec)
    if now = invalid then
        node.description = ""
        node.nowProgress = 0.0
    else
        node.description = u_text(now.title)
        node.nowProgress = live_progressOf(now, nowSec)
    end if
end sub

sub pv_onOverlayFocused()
    m.overlayTimer.control = "stop"
    m.overlayTimer.control = "start"
end sub

' Guide data for the overlay rows around the focused one.
sub pv_askOverlayGuide()
    if not m.overlay.visible or m.list.Count() = 0 then return
    nowSec = u_nowSec()
    w = live_window(m.oList.itemFocused, m.list.Count(), 4, 10)
    stale = live_staleChannels(m.list, w.first, w.last, m.nowCache, nowSec, 600)
    if stale.Count() = 0 then return
    pv_cancel("overlay")
    for each ch in stale
        m.nowCache[u_text(ch.id)] = { at: nowSec, now: invalid, next: invalid }
    end for
    m.reqs.overlay = epg_send("nowNext", { sourceId: m.sourceId, channels: stale }, m.top, "onNowNext")
end sub

sub pv_onOverlaySelected()
    i = m.oList.itemSelected
    if i < 0 or i >= m.list.Count() then return
    pv_closePanels()
    m.top.setFocus(true)
    if i = m.index and m.mode = "live" and not m.errorShown then
        pv_showBanner()
        return
    end if
    pv_rememberPrevious()
    m.mode = "live"
    m.video.enableUI = false
    pv_tune(i, true)
end sub

' ---- mini guide (Right) -------------------------------------------------------------------------

sub pv_openGuide()
    pv_closePanels()
    m.bannerTimer.control = "stop"
    m.banner.visible = false
    item = m.item
    m.gTitle.text = live_f("player.guideTitle", { name: live_itemName(item) })
    m.gSub.text = u_clockText(u_nowSec(), m.use24h)
    m.gHint.text = ""
    m.gMsg.text = ""
    m.gList.content = CreateObject("roSGNode", "ContentNode")
    m.guideItems = []
    m.gSpinner.text = live_t("player.guideLoading")
    m.gSpinner.active = true
    m.guide.visible = true
    m.gList.setFocus(true)
    nowSec = u_nowSec()
    back = 3 * 3600
    if u_bool(item.archive) then back = 24 * 3600
    pv_cancel("guide")
    m.reqs.guide = epg_send("range", { sourceId: m.sourceId, channels: [item], from: nowSec - back, to: nowSec + 12 * 3600 }, m.top, "onGuide")
end sub

sub onGuide(res as object)
    if res.reqId <> m.reqs.guide then return
    m.reqs.guide = ""
    m.gSpinner.active = false
    progs = []
    if res.ok and type(res.data) = "roAssociativeArray" then progs = u_arr(res.data.Lookup(u_text(m.item.id)))
    if progs.Count() = 0 then
        m.gMsg.text = live_t("player.guideEmpty")
        if not res.ok then m.gMsg.text = str_errorOf(res.error)
        return
    end if
    nowSec = u_nowSec()
    m.guideItems = progs
    root = CreateObject("roSGNode", "ContentNode")
    for each p in progs
        node = root.createChild("ContentNode")
        isNow = u_num(p.start) <= nowSec and nowSec < u_num(p.stop)
        past = u_num(p.stop) <= nowSec
        archive = live_canCatchUp(m.item, p, nowSec)
        line2 = live_timeRange(p, m.use24h)
        if isNow then
            leftText = live_leftText(p, nowSec)
            if leftText <> "" then line2 = line2 + "  ·  " + leftText
        end if
        node.setFields({ title: u_text(p.title), description: u_clockText(u_num(p.start), m.use24h), shortDescriptionLine2: line2 })
        node.addFields({ nowProgress: live_progressOf(p, nowSec), isNow: isNow, past: past, archive: archive })
    end for
    m.gList.content = root
    idx = live_nowIndex(progs, nowSec)
    if idx < 0 then idx = 0
    m.gList.jumpToItem = idx
    pv_onGuideFocused()
end sub

sub pv_onGuideFocused()
    i = m.gList.itemFocused
    if i < 0 or i >= m.guideItems.Count() then
        m.gHint.text = ""
        return
    end if
    if live_canCatchUp(m.item, m.guideItems[i], u_nowSec()) then
        m.gHint.text = live_t("player.guideWatch")
    else
        m.gHint.text = ""
    end if
end sub

' OK on a programme with an archive plays it from its start (catch-up mode).
sub pv_onGuideSelected()
    i = m.gList.itemSelected
    if i < 0 or i >= m.guideItems.Count() then return
    p = m.guideItems[i]
    if not live_canCatchUp(m.item, p, u_nowSec()) then
        pv_closePanels()
        m.top.setFocus(true)
        pv_showBanner()
        return
    end if
    pv_closePanels()
    play({
        mode: "catchup",
        sourceId: m.sourceId,
        item: m.item,
        list: m.list,
        index: m.index,
        programme: p,
        title: u_text(p.title),
        subtitle: live_itemName(m.item),
        groupName: u_str(m.req.groupName),
        groupIndex: m.req.groupIndex
    })
end sub

sub pv_closePanels()
    m.overlay.visible = false
    m.guide.visible = false
    m.overlayTimer.control = "stop"
    pv_cancel("guide")
    if m.oList.hasFocus() or m.gList.hasFocus() then pv_focusPlayback()
end sub

' Focus back to playback: the Video node for VOD and catch-up (its trick play), else the view.
sub pv_focusPlayback()
    if m.mode <> "live" and not m.errorShown and pv_vbHasFocusTarget() then
        pv_vbFocusButton()
    else
        m.top.setFocus(true)
    end if
end sub

' true when the VOD bar shows its buttons (focus belongs on them).
function pv_vbHasFocusTarget() as boolean
    return m.vodBar.visible and m.vbButtons.visible
end function

' ---- VOD and catch-up ----------------------------------------------------------------------------

function pv_newVodState(old as dynamic) as object
    start = 0
    if old <> invalid then start = u_num(old.start)
    return { start: start, lastSave: u_nowSec(), watched: false, duration: 0, upNextShown: false, upNextDismissed: false, upNextAt: 0 }
end function

sub pv_startVod()
    m.banner.visible = false
    m.item = u_aa(m.req.item)
    if m.mode = "catchup" then
        m.kind = "live"
        m.ref = mdl_ref(m.sourceId, "live", u_text(m.item.id))
        m.vod = invalid
    else
        m.ref = mdl_ref(m.sourceId, m.kind, u_text(m.item.id))
        m.vod = pv_newVodState(invalid)
        m.vod.start = live_resumeFrom(m.req.startPosition, st_position(m.ref))
        m.vod.watched = st_isWatched(m.ref)
    end if
    ' The player draws its own controls: with the Video node's UI on, it takes OK and * for its own
    ' bar and the system options menu, and the app's menu never opens.
    m.video.enableUI = false
    m.vodBar.visible = false
    m.seekTarget = -1
    m.vodName.text = u_str(m.req.title)
    if m.vodName.text = "" then m.vodName.text = live_itemName(m.item)
    m.vodSub.text = u_str(m.req.subtitle)
    m.vodTitle.visible = true
    m.bannerTimer.control = "stop"
    m.bannerTimer.control = "start"
    pv_takeFocus(m.top)
    if par_needsPin(m.ref, pv_groupName()) then
        pv_askPin()
        return
    end if
    m.retried = false
    pv_showLoadArt()
    if pv_relayOn() then
        cancelPreload()
    else if pv_usePreload() then
        return
    end if
    pv_requestStream()
end sub

' The title's backdrop (or poster) behind the spinner until the picture starts.
sub pv_showLoadArt()
    uri = u_str(m.req.backdrop)
    if uri = "" then uri = u_text(m.item.backdrop)
    if uri = "" then uri = u_text(m.item.poster)
    if uri = "" then uri = u_text(m.item.still)
    m.loadPoster.uri = uri
    m.loadArt.visible = uri <> ""
end sub

' The position in the title, in seconds. A relayed stream starts at the relay's offset, so its
' Video position counts from there; while a relay start loads, it is the offset asked for.
function pv_currentPosition() as integer
    if m.rl <> invalid then
        if m.rl.loading then return m.rl.offset
        return m.rl.offset + Int(m.video.position)
    end if
    return Int(m.video.position)
end function

' The title's full length in seconds (0 when unknown). The relay reports it; its HLS playlist
' covers only what follows the offset.
function pv_duration() as integer
    ' A growing EVENT playlist cannot tell us the length of the title.
    if m.rl <> invalid then return m.rl.duration
    return Int(m.video.duration)
end function

' VOD position: saved every 10 s and on exit; watched past 92%; Up next near the end.
sub pv_onPosition()
    if m.vodTitle.visible and m.video.position > 4 then m.vodTitle.visible = false
    if m.vodBar.visible and m.seekTarget < 0 then pv_vbUpdate()
    if m.vod = invalid or m.mode <> "vod" then return
    if m.rl <> invalid and m.rl.loading then return
    posSec = pv_currentPosition()
    dur = pv_duration()
    if dur > 0 then m.vod.duration = dur
    nowSec = u_nowSec()
    if posSec > 0 and live_saveDue(m.vod.lastSave, nowSec) then pv_saveVod(false)
    if not m.vod.watched and dur > 0 and mdl_isWatchedAt(posSec, dur) then
        m.vod.watched = true
        st_setWatched(m.ref, true)
    end if
    if not m.vod.upNextShown and not m.vod.upNextDismissed and live_upNextDue(posSec, dur) then
        if pv_hasNext() then pv_showUpNext()
    end if
end sub

' Saves the resume point (and flushes the Store when `flush`).
sub pv_saveVod(flush as boolean)
    v = m.vod
    if v = invalid or m.ref = "" then return
    posSec = pv_currentPosition()
    dur = pv_duration()
    if dur <= 0 then dur = v.duration
    v.lastSave = u_nowSec()
    if posSec > 0 then
        st_setPosition(m.ref, pv_vodName(), posSec, dur, pv_positionInfo())
    end if
    if flush then st_flush()
end sub

' The name a resume point is saved under: an episode's own name ("Show S1 E2", from the Series
' page) when it has one, else the request title.
function pv_vodName() as string
    name = ""
    if m.kind = "episode" then name = u_text(m.item.name)
    if name = "" then name = u_str(m.req.title)
    if name = "" then name = live_itemName(m.item)
    return name
end function

' Episodes keep their series and label with the position ({ s, e }), for Continue watching: the
' item's own positionInfo (Series page), else the request's seriesRef, series or seriesId (Home,
' Search, Library), with the season from the item or the request.
function pv_positionInfo() as dynamic
    if m.kind <> "episode" then return invalid
    own = u_aa(m.item.positionInfo)
    if u_str(own.s) <> "" then return { s: u_str(own.s), e: u_str(own.e) }
    info = {}
    seriesRef = u_str(m.req.seriesRef)
    if seriesRef = "" then
        seriesId = u_text(u_aa(m.req.series).id)
        if seriesId = "" then seriesId = u_text(m.req.seriesId)
        if seriesId <> "" then seriesRef = mdl_ref(m.sourceId, "series", seriesId)
    end if
    if seriesRef <> "" then info.s = seriesRef
    season = u_num(m.item.season)
    if season <= 0 then season = u_num(m.req.season)
    info.e = mdl_episodeLabel(season, u_num(m.item.num))
    return info
end function

sub pv_vodFinished()
    if m.vod <> invalid then
        st_setWatched(m.ref, true)
        st_clearPosition(m.ref)
        st_flush()
        m.vod = invalid
    end if
    if pv_hasNext() and pv_upNextOn() then
        pv_playNext()
    else
        pv_close()
    end if
end sub

function pv_upNextOn() as boolean
    return u_bool(st_getSetting("upNext"))
end function

function pv_hasNext() as boolean
    if m.kind <> "episode" or not pv_upNextOn() then return false
    return live_nextIndex(m.list, m.index) >= 0
end function

sub pv_showUpNext()
    ' A menu is open: the card waits until it closes (the position ticks every second).
    if not m.top.isInFocusChain() then return
    nxt = m.list[m.index + 1]
    m.vod.upNextShown = true
    m.vod.upNextAt = u_nowSec()
    m.upLabel.text = live_t("player.upNext")
    title = live_itemName(nxt)
    if u_num(nxt.num) > 0 then title = mdl_episodeLabel(u_num(m.req.season), u_num(nxt.num)) + "  " + title
    m.upTitle.text = title
    m.upCount.text = live_f("player.upNextIn", { n: 10 })
    m.upPlay.text = live_t("player.playNow")
    m.upHint.text = live_t("player.upNextHint")
    m.upNext.visible = true
    m.upPlay.setFocus(true)
    m.upNextTimer.control = "start"
end sub

sub pv_onUpNextTick()
    if m.vod = invalid or not m.upNext.visible then
        m.upNextTimer.control = "stop"
        return
    end if
    remain = live_countdown(m.vod.upNextAt, u_nowSec())
    m.upCount.text = live_f("player.upNextIn", { n: remain })
    if remain <= 0 then pv_playNext()
end sub

sub pv_dismissUpNext()
    m.upNext.visible = false
    m.upNextTimer.control = "stop"
    if m.vod <> invalid then m.vod.upNextDismissed = true
    m.top.setFocus(true)
end sub

sub pv_togglePause()
    if m.video.state = "paused" then
        m.video.control = "resume"
    else if m.video.state = "playing" then
        m.video.control = "pause"
    end if
end sub

' Seeks by `seconds`. Presses in a row add up (the bar previews the target) and one seek follows
' 0.6 s after the last, so the stream doesn't rebuffer at every press.
sub pv_seekBy(seconds as integer)
    base = m.seekTarget
    if base < 0 then base = pv_currentPosition()
    m.seekTarget = live_seekTarget(base, seconds, pv_duration())
    m.seekTimer.control = "stop"
    m.seekTimer.control = "start"
    pv_vbShow(pv_vbHasFocus())
end sub

' What the title's audio is and what this Roku decodes (debug console, never the address).
sub pv_logAudio()
    print "PlayerView: audio format "; m.video.audioFormat; ", video "; m.video.videoFormat; ", track "; m.video.audioTrack
    for each t in u_arr(m.video.availableAudioTracks)
        print "PlayerView: audio track "; u_str(t.Track); " | "; u_str(t.Language); " | "; u_str(t.Name)
    end for
    if m.audioCaps = invalid then
        di = CreateObject("roDeviceInfo")
        caps = []
        for each codec in ["aac", "ac3", "eac3", "dts", "truehd", "opus", "flac", "mp3", "vorbis", "lpcm"]
            r = di.CanDecodeAudio({ Codec: codec })
            ok = false
            if type(r) = "roAssociativeArray" then ok = r.result = true
            caps.Push(codec + "=" + ok.ToStr())
        end for
        m.audioCaps = caps.Join(" ")
        print "PlayerView: audio decode "; m.audioCaps
    end if
end sub

' A title playing without sound: its only audio is a format this Roku and TV can't play (DTS,
' TrueHD). Another audio track is tried first; else the user hears why and can look for other
' versions of the movie.
sub pv_checkAudio()
    if m.item = invalid or m.mode <> "vod" then return
    fmt = LCase(u_str(m.video.audioFormat))
    if fmt <> "" and fmt <> "none" then return
    ' Relayed in copy mode: compat mode converts the audio, which is the real fix.
    if pv_relayCanCompat() then
        print "PlayerView: no playable audio, relay compat"
        pv_relayCompatFrom(pv_currentPosition())
        return
    end if
    tracks = u_arr(m.video.availableAudioTracks)
    if not m.audioRetried and tracks.Count() > 0 then
        m.audioRetried = true
        m.video.audioTrack = u_str(tracks[0].Track)
        m.audioTimer.control = "start"
        return
    end if
    print "PlayerView: no playable audio"
    nav_toast(live_t("vod.noAudioToast"), "info")
    pv_menu(live_t("vod.noAudioTitle"), [{ id: "others", label: live_t("vod.findOthers") }, { id: "keep", label: live_t("vod.keepWatching") }], { target: "noaudio" })
end sub

' Leaves the player and searches for other versions of this title.
sub pv_findOthers()
    m.searchAfter = live_searchTitle(pv_requestTitle(m.req, m.item))
    pv_close()
end sub

sub pv_logBuffering()
    st = m.video.bufferingStatus
    pct = -1
    if type(st) = "roAssociativeArray" then pct = u_num(st.percentage)
    si = m.video.streamInfo
    kbps = 0
    if type(si) = "roAssociativeArray" then kbps = u_num(si.measuredBitrate)
    print "PlayerView: buffering "; pct; "% at "; m.tClock.TotalMilliseconds(); " ms, measured "; kbps; " kbps, format "; m.format
    ' A relayed title buffering 18 s or more (at the start or mid-play) gets its compat attempt.
    if m.video.state <> "buffering" then return
    if m.bufClock.TotalMilliseconds() >= 18000 then
        if pv_canRelayLive() then
            pv_relayRequest(0, "live")
            return
        else if m.rl <> invalid and m.rl.sid <> "" then
            if pv_relayCanCompat() then
                pv_relayCompatFrom(pv_currentPosition())
            else
                pv_onVideoError()
            end if
            return
        end if
    end if
    if m.mode = "vod" and not m.stallAsked and not pv_relayCanCompat() and not m.tSeen.DoesExist("playing") and m.tClock.TotalMilliseconds() > 25000 then
        m.stallAsked = true
        nav_toast(live_t("vod.stallToast"), "info")
        pv_menu(live_t("vod.stallTitle"), [{ id: "others", label: live_t("vod.findOthers") }, { id: "keep", label: live_t("vod.keepWaiting") }], { target: "noaudio" })
    end if
end sub

sub pv_seekCommit()
    if m.seekTarget < 0 then return
    target = m.seekTarget
    m.seekTarget = -1
    if m.rl = invalid then
        m.video.seek = target
    else
        ' Roku clamps seeks near the growing EVENT edge. Only seek locally well
        ' inside the playlist. A new session can start right at any other target.
        relative = target - m.rl.offset
        if not m.rl.loading and relative >= 0 and relative + 45 < Int(m.video.duration) then
            m.video.seek = relative
        else
            if m.vod <> invalid then m.vod.start = target
            m.retried = false
            pv_relayRequest(target, m.rl.mode)
        end if
    end if
    pv_vbUpdate()
end sub

' Seeks straight to `target` seconds (Start over).
sub pv_seekTo(target as integer)
    m.seekTimer.control = "stop"
    m.seekTarget = target
    pv_seekCommit()
end sub

' ---- relay ---------------------------------------------------------------------------------------
'
' Movies and episodes of the source in m.global.relay ({ url, key, sourceId }) play through the
' relay worker: relayStream answers { url, format: "hls", offset, duration, mode, sid }, an HLS
' stream starting at `offset` of the title, `duration` its full length. Positions shown, saved and
' sought are the title's (offset + Video position). relayStop, relayPing and relayStream all go
' through the one serialized catalog queue, so a stop always reaches the relay before the next
' start or direct stream request. The address and key never reach the player's logs.
'
' m.rl = { sourceId, sid, reqId, offset, duration, mode: "copy" | "compat", compatTried, loading }

' true when the current title goes through the relay.
function pv_relayOn() as boolean
    if m.relayOff then return false
    return live_relayApplies(m.global.relay, m.sourceId, m.mode, m.kind)
end function

function pv_canRelayLive() as boolean
    if m.mode <> "live" or m.rl <> invalid or m.relayOff then return false
    if m.tunedRef <> m.ref or m.prevPending or m.errorShown then return false
    return u_text(u_aa(m.global.relay).sourceId) = m.sourceId and m.sourceId <> ""
end function

' true while the relayed title may still get its one automatic compat attempt.
function pv_relayCanCompat() as boolean
    return m.rl <> invalid and m.rl.mode = "copy" and not m.rl.compatTried
end function

' Starts the relay for the current title at `ss` seconds, ending any session or start before it.
sub pv_relayRequest(ss as integer, mode as string)
    pv_relayEnd()
    pv_cancel("stream")
    m.video.control = "stop"
    m.video.content = invalid
    if m.rl = invalid then m.rl = { sourceId: m.sourceId, sid: "", reqId: "", offset: 0, duration: 0, mode: mode, compatTried: false, loading: true }
    if ss < 0 then ss = 0
    m.rl.sourceId = m.sourceId
    m.rl.offset = ss
    m.rl.mode = mode
    m.rl.loading = true
    ' The new stream gets its own start checks (audio, stall, buffering).
    m.tClock.Mark()
    m.tSeen = {}
    m.audioRetried = false
    m.stallAsked = false
    m.audioTimer.control = "stop"
    m.bufTimer.control = "stop"
    m.lastState = ""
    m.top.state = "loading"
    m.spinner.text = live_f("player.loading", { name: live_itemName(m.item) })
    m.spinner.active = true
    print "PlayerView: relay start at "; ss; " s, "; mode
    op = "relayStream"
    if m.mode = "live" then op = "relayLive"
    m.rl.reqId = cat_send(op, { sourceId: m.sourceId, kind: m.kind, item: m.item, ss: ss, mode: mode }, m.top, "onStreamUrl")
    m.reqs.stream = m.rl.reqId
end sub

' The automatic compat attempt from `at` seconds (once per title).
sub pv_relayCompatFrom(at as integer)
    m.rl.compatTried = true
    if m.vod <> invalid then m.vod.start = at
    pv_relayRequest(at, "compat")
    m.spinner.text = live_t("player.relayCompat")
end sub

sub pv_onRelayStream(res as object)
    rl = m.rl
    rl.reqId = ""
    if not res.ok or type(res.data) <> "roAssociativeArray" then
        code = "unknown"
        if type(res.error) = "roAssociativeArray" then code = u_str(res.error.code)
        print "PlayerView: relay start failed ("; code; ")"
        if m.mode <> "live" and live_relayDirectOk(code) then
            ' The relay can't be reached: stop whatever it may have begun (queued ahead of the
            ' direct request), then play straight from the provider from the same place.
            cat_post("relayStop", { sourceId: rl.sourceId, sid: "" })
            start = rl.offset
            m.rl = invalid
            m.relayOff = true
            m.relayPingTimer.control = "stop"
            if m.vod <> invalid then m.vod.start = start
            nav_toast(live_t("player.relayDirect"), "info")
            pv_requestStream()
            return
        end if
        ' The relay may hold a provider connection after a failed start.
        cat_post("relayStop", { sourceId: rl.sourceId, sid: "" })
        pv_showError(str_errorOf(res.error))
        return
    end if
    data = res.data
    rl.sid = u_str(data.sid)
    if data.offset <> invalid then rl.offset = u_num(data.offset)
    rl.duration = u_num(data.duration)
    mode = u_str(data.mode)
    if mode <> "" then rl.mode = mode
    m.format = "hls"
    if m.vod <> invalid then m.vod.start = rl.offset
    if rl.sid <> "" then
        m.relayPingTimer.control = "stop"
        m.relayPingTimer.control = "start"
    end if
    content = pv_makeContent(data, "hls", pv_requestTitle(m.req, m.item), m.mode = "live", 0)
    if m.mode = "vod" then content.PlayStart = 0
    m.video.content = content
    m.video.control = "play"
    if m.mode <> "live" then pv_takeFocus(m.top)
end sub

' Ends the relay session or pending start (keeps m.rl's offset and compat state).
sub pv_relayEnd()
    m.relayPingTimer.control = "stop"
    rl = m.rl
    if rl = invalid then return
    ' The offset becomes where the title was, so positions read after the end stay right.
    if not rl.loading then rl.offset = pv_currentPosition()
    pending = rl.reqId <> ""
    if pending then
        cat_cancel(rl.reqId)
        if m.reqs.stream = rl.reqId then m.reqs.stream = ""
        rl.reqId = ""
    end if
    if rl.sid <> "" or pending then
        cat_post("relayStop", { sourceId: rl.sourceId, sid: rl.sid })
    end if
    rl.sid = ""
    rl.loading = true
end sub

' Every 15 s while a session runs (playing, paused or buffering), so the relay doesn't end it as
' idle.
sub pv_relayPing()
    if m.rl = invalid or m.rl.sid = "" then
        m.relayPingTimer.control = "stop"
        return
    end if
    cat_post("relayPing", { sourceId: m.rl.sourceId, sid: m.rl.sid })
end sub

' ---- VOD controls bar ----------------------------------------------------------------------------

sub pv_vbBuildButtons()
    m.vbIds = ["playpause", "back10", "fwd30", "audio", "subs", "restart", "more"]
    labels = { playpause: live_t("vod.pause"), back10: live_t("vod.back10"), fwd30: live_t("vod.fwd30"), audio: live_t("vod.audio"), subs: live_t("vod.subs"), restart: live_t("vod.restart"), more: live_t("vod.more") }
    for each id in m.vbIds
        b = m.vbButtons.createChild("ActionButton")
        b.id = "vb_" + id
        b.minWidth = 150
        b.height = 60
        if id = "playpause" then b.icon = "play"
        b.text = labels[id]
        b.observeField("selected", "pv_vbOnSelected")
    end for
end sub

function pv_vbHasFocus() as boolean
    return m.vodBar.visible and m.vbButtons.visible and m.vbButtons.isInFocusChain()
end function

sub pv_vbFocusButton()
    if m.vbFocus < 0 or m.vbFocus >= m.vbButtons.getChildCount() then m.vbFocus = 0
    m.vbButtons.getChild(m.vbFocus).setFocus(true)
end sub

' Shows the bar; withButtons moves focus onto its buttons (else it shows progress only).
sub pv_vbShow(withButtons as boolean)
    m.vbTitle.text = m.vodName.text
    m.vbSub.text = m.vodSub.text
    m.vbHint.text = live_t("vod.hint")
    m.vodTitle.visible = false
    m.vodBar.visible = true
    m.vbButtons.visible = withButtons
    m.vbHint.visible = withButtons
    pv_vbUpdate()
    if withButtons and m.top.isInFocusChain() then pv_vbFocusButton()
    m.vbTimer.control = "stop"
    m.vbTimer.control = "start"
end sub

sub pv_vbHide()
    hadFocus = pv_vbHasFocus()
    m.vodBar.visible = false
    m.vbTimer.control = "stop"
    if hadFocus then m.top.setFocus(true)
end sub

' Hides after 5 s without keys, but never while paused or seeking.
sub pv_vbAutoHide()
    if m.video.state = "paused" or m.seekTarget >= 0 then
        m.vbTimer.control = "start"
        return
    end if
    pv_vbHide()
end sub

sub pv_vbUpdate()
    if not m.vodBar.visible then return
    dur = pv_duration()
    at = pv_currentPosition()
    if m.seekTarget >= 0 then at = m.seekTarget
    p = 0.0
    if dur > 0 then p = at / dur
    if p > 1 then p = 1
    m.vbBar.progress = p
    m.vbKnob.translation = [96 + Int(1728 * p) - 10, 800]
    m.vbPos.text = live_hms(at)
    if dur > 0 then
        m.vbEnd.text = live_f("vod.left", { time: live_hms(dur - at) }) + "   /   " + live_hms(dur)
    else
        m.vbEnd.text = ""
    end if
    paused = m.video.state = "paused"
    if paused then
        m.vbState.text = live_t("vod.paused")
    else
        m.vbState.text = ""
    end if
    if m.vbButtons.getChildCount() > 0 then
        pp = m.vbButtons.getChild(0)
        if paused then
            pp.text = live_t("vod.play")
        else
            pp.text = live_t("vod.pause")
        end if
    end if
end sub

sub pv_vbOnSelected(event as object)
    node = event.getRoSGNode()
    id = Mid(node.id, 4)
    m.vbTimer.control = "stop"
    m.vbTimer.control = "start"
    if id = "playpause" then
        pv_togglePause()
    else if id = "back10" then
        pv_seekBy(-10)
    else if id = "fwd30" then
        pv_seekBy(30)
    else if id = "audio" then
        pv_handleMenu("audio", { target: "main" })
    else if id = "subs" then
        pv_handleMenu("subtitles", { target: "main" })
    else if id = "restart" then
        pv_seekTo(0)
    else if id = "more" then
        pv_optionsMenu()
    end if
end sub

' Keys for VOD and catch-up while no panel, card or error is up.
function pv_vodKey(key as string) as boolean
    if pv_vbHasFocus() then
        m.vbTimer.control = "stop"
        m.vbTimer.control = "start"
        if key = "left" or key = "right" then
            stepBy = 1
            if key = "left" then stepBy = -1
            n = m.vbButtons.getChildCount()
            m.vbFocus = (m.vbFocus + stepBy + n) mod n
            pv_vbFocusButton()
        else if key = "up" or key = "back" then
            pv_vbHide()
        else if key = "play" then
            pv_togglePause()
        else if key = "rewind" or key = "fastforward" then
            pv_seekBy(live_upNextSeek(key) * 3)
        end if
        return true
    end if
    if key = "back" then
        if m.vodBar.visible then
            pv_vbHide()
        else
            pv_close()
        end if
    else if key = "OK" or key = "down" then
        pv_vbShow(true)
    else if key = "up" then
        if m.mode = "catchup" then
            pv_zap(live_zapStep(key))
        else
            pv_vbShow(true)
        end if
    else if key = "play" then
        pv_togglePause()
        pv_vbShow(false)
    else if key = "left" or key = "right" then
        pv_seekBy(live_upNextSeek(key))
    else if key = "rewind" or key = "fastforward" then
        pv_seekBy(live_upNextSeek(key) * 3)
    else if key = "replay" then
        pv_seekBy(-10)
    end if
    return true
end function

' Plays the next episode in the list (Up next, or the end of this one).
sub pv_playNext()
    m.upNext.visible = false
    m.upNextTimer.control = "stop"
    i = live_nextIndex(m.list, m.index)
    if i < 0 then
        pv_close()
        return
    end if
    if m.vod <> invalid then
        st_setWatched(m.ref, true)
        st_clearPosition(m.ref)
        st_flush()
        m.vod = invalid
    end if
    nxt = m.list[i]
    nextReq = u_merge(m.req, { item: nxt, index: i, startPosition: 0 })
    ' The Series page's requests title every episode with the show; others name the episode.
    if u_str(m.req.seriesRef) = "" then nextReq.title = live_itemName(nxt)
    if u_str(nxt.subtitle) <> "" then nextReq.subtitle = u_str(nxt.subtitle)
    play(nextReq)
end sub

' ---- options menu --------------------------------------------------------------------------------

sub pv_menu(title as string, items as object, context as object)
    if items.Count() = 0 then return
    menu = CreateObject("roSGNode", "ContextMenu")
    menu.title = title
    menu.items = items
    menu.context = context
    menu.observeField("chosen", "pv_onMenuChosen")
    nav_showDialog(menu)
end sub

sub pv_optionsMenu()
    items = [
        { id: "audio", label: live_t("player.audio") },
        { id: "subtitles", label: live_t("player.subtitles") }
    ]
    sleepLabel = live_t("player.sleep")
    if m.sleepEnds > 0 then sleepLabel = live_f("player.sleepOn", { left: live_sleepLeftText(m.sleepEnds - u_nowSec()) })
    items.Push({ id: "sleep", label: sleepLabel })
    if m.info.visible then
        items.Push({ id: "info", label: live_t("player.hideInfo") })
    else
        items.Push({ id: "info", label: live_t("player.streamInfo") })
    end if
    if m.mode = "live" or m.mode = "catchup" then
        if st_isFavorite(mdl_ref(m.sourceId, "live", u_text(m.item.id))) then
            items.Push({ id: "fav", label: live_t("menu.removeFavorite") })
        else
            items.Push({ id: "fav", label: live_t("menu.addFavorite") })
        end if
    end if
    if m.mode = "catchup" then items.Push({ id: "live", label: live_t("menu.watch") })
    if m.mode = "vod" then
        if st_isWatched(m.ref) then
            items.Push({ id: "unwatched", label: live_t("player.markUnwatched") })
        else
            items.Push({ id: "watched", label: live_t("player.markWatched") })
        end if
        items.Push({ id: "restart", label: live_t("player.restart") })
    end if
    pv_menu(live_t("player.optionsTitle"), items, { target: "main" })
end sub

' Menu choices run straight away: MainScene leaves focus where a choice puts it (a submenu, the
' Video node).
sub pv_onMenuChosen(event as object)
    chosen = event.getData()
    if chosen = "" or m.item = invalid then return
    pv_handleMenu(chosen, u_aa(event.getRoSGNode().context))
end sub

sub pv_handleMenu(chosen as string, ctx as object)
    target = u_str(ctx.target)
    if target = "noaudio" then
        if chosen = "others" then pv_findOthers()
        return
    end if
    if target = "audio" then
        m.video.audioTrack = chosen
    else if target = "subtitles" then
        if chosen = "@off" then
            m.video.globalCaptionMode = "Off"
        else
            m.video.subtitleTrack = chosen
            m.video.globalCaptionMode = "On"
        end if
    else if target = "sleep" then
        pv_setSleep(Int(Val(chosen)))
    else if chosen = "audio" then
        items = live_audioItems(m.video.availableAudioTracks, u_str(m.video.audioTrack))
        if items.Count() <= 1 then
            nav_toast(live_t("player.noAudio"), "info")
        else
            pv_menu(live_t("player.audio"), items, { target: "audio" })
        end if
    else if chosen = "subtitles" then
        tracks = m.video.availableSubtitleTracks
        if u_arr(tracks).Count() = 0 then
            nav_toast(live_t("player.noSubtitles"), "info")
        else
            on = u_str(m.video.globalCaptionMode) = "On"
            pv_menu(live_t("player.subtitles"), live_subtitleItems(tracks, u_str(m.video.subtitleTrack), on), { target: "subtitles" })
        end if
    else if chosen = "sleep" then
        items = []
        for each n in live_sleepChoices()
            if n = 0 then
                items.Push({ id: "0", label: live_t("player.sleepOff") })
            else
                items.Push({ id: n.ToStr(), label: live_f("player.sleepMinutes", { n: n }) })
            end if
        end for
        pv_menu(live_t("player.sleep"), items, { target: "sleep" })
    else if chosen = "info" then
        pv_toggleInfo()
    else if chosen = "fav" then
        pv_toggleFavorite()
    else if chosen = "live" then
        m.mode = "live"
        m.video.enableUI = false
        m.top.setFocus(true)
        pv_tune(m.index, true)
    else if chosen = "watched" then
        st_setWatched(m.ref, true)
        if m.vod <> invalid then m.vod.watched = true
        nav_toast(live_t("player.watched"), "success")
    else if chosen = "unwatched" then
        st_setWatched(m.ref, false)
        if m.vod <> invalid then m.vod.watched = false
        nav_toast(live_t("player.unwatched"), "info")
    else if chosen = "restart" then
        pv_seekTo(0)
    end if
end sub

sub pv_toggleFavorite()
    ref = mdl_ref(m.sourceId, "live", u_text(m.item.id))
    name = live_itemName(m.item)
    if st_listRemove("favorites", ref) then
        nav_toast(live_f("toast.favRemoved", { name: name }), "info")
    else
        entry = { r: ref, n: name }
        gi = -1
        if m.item.groupIndex <> invalid then
            gi = u_num(m.item.groupIndex)
        else if m.req.groupIndex <> invalid then
            gi = u_num(m.req.groupIndex)
        end if
        if gi >= 0 then entry.g = gi
        st_listPut("favorites", entry)
        nav_toast(live_f("toast.favAdded", { name: name }), "success")
    end if
    m.overlayList = invalid
    if m.banner.visible then pv_updateBanner()
end sub

' ---- sleep timer ---------------------------------------------------------------------------------

sub pv_setSleep(minutes as integer)
    if minutes <= 0 then
        pv_sleepClear()
        nav_toast(live_t("player.sleepCanceled"), "info")
        return
    end if
    m.sleepEnds = u_nowSec() + minutes * 60
    m.sleepWarned = false
    m.fade.opacity = 0
    m.sleepTimer.control = "start"
    nav_toast(live_f("player.sleepSet", { n: minutes }), "success")
    if m.banner.visible then pv_updateBanner()
end sub

sub pv_sleepClear()
    m.sleepEnds = 0
    m.sleepWarned = false
    m.sleepTimer.control = "stop"
    m.fade.opacity = 0
end sub

' Each second: the last 30 s fade the picture to black (a Roku channel can't set the volume),
' a minute before the end a toast warns, and at zero live TV stops and VOD pauses.
sub pv_onSleepTick()
    if m.sleepEnds <= 0 then
        m.sleepTimer.control = "stop"
        return
    end if
    remain = m.sleepEnds - u_nowSec()
    m.fade.opacity = live_sleepFade(remain)
    if remain <= 60 and not m.sleepWarned then
        m.sleepWarned = true
        nav_toast(live_t("player.sleepWarning"), "info")
    end if
    if remain > 0 then return
    pv_sleepClear()
    nav_toast(live_t("player.sleepDone"), "info")
    if m.mode = "vod" then
        m.video.control = "pause"
        pv_saveVod(true)
    else
        pv_close()
    end if
end sub

' ---- stream info ---------------------------------------------------------------------------------

sub pv_buildInfoRows()
    for i = 0 to 5
        row = m.infoRows.createChild("Group")
        row.translation = [0, i * 44]
        labelNode = row.createChild("Label")
        th_font(labelNode, "caption", false)
        labelNode.width = 200
        labelNode.height = 40
        labelNode.vertAlign = "center"
        valueNode = row.createChild("Label")
        th_font(valueNode, "body", true)
        valueNode.translation = [208, 0]
        valueNode.width = 256
        valueNode.height = 40
        valueNode.vertAlign = "center"
    end for
end sub

sub pv_toggleInfo()
    if m.info.visible then
        m.info.visible = false
        m.infoTimer.control = "stop"
        return
    end if
    m.infoTitle.text = live_t("info.title")
    m.info.visible = true
    pv_updateInfo()
    m.infoTimer.control = "start"
end sub

' What the Video node reports, once a second while the panel is open (never the URL).
sub pv_updateInfo()
    if not m.info.visible then
        m.infoTimer.control = "stop"
        return
    end if
    seg = m.video.streamingSegment
    size = live_segmentSize(seg)
    if size.width = 0 then size = live_segmentSize(m.video.downloadedSegment)
    rate = live_segmentBitrate(seg)
    measured = 0
    si = m.video.streamInfo
    if type(si) = "roAssociativeArray" then
        ' streamInfo reports kbps.
        if rate = 0 then rate = u_num(si.streamBitrate) * 1000
        measured = u_num(si.measuredBitrate) * 1000
    end if
    rows = live_streamInfoRows({
        width: size.width,
        height: size.height,
        videoFormat: u_str(m.video.videoFormat),
        audioFormat: u_str(m.video.audioFormat),
        streamBitrate: rate,
        measuredBitrate: measured,
        format: m.format
    })
    for i = 0 to rows.Count() - 1
        if i < m.infoRows.getChildCount() then
            row = m.infoRows.getChild(i)
            row.getChild(0).text = rows[i].label
            row.getChild(1).text = rows[i].value
        end if
    end for
end sub

' ---- keys ----------------------------------------------------------------------------------------

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return true
    if m.upNext.visible and m.upPlay.hasFocus() then
        if key = "back" then
            pv_dismissUpNext()
        else if key = "play" then
            ' Pausing in the credits keeps this episode: the card goes, playback pauses or resumes.
            pv_dismissUpNext()
            pv_togglePause()
        else if key = "rewind" or key = "left" or key = "fastforward" or key = "right" then
            ' Seeking keeps this episode too; the Video node has focus again for the next press.
            pv_dismissUpNext()
            pv_seekBy(live_upNextSeek(key))
        end if
        return true
    end if
    if m.overlay.visible then
        if key = "back" or key = "left" or key = "right" then
            pv_closePanels()
            if m.mode = "live" then pv_showBanner()
        else if key = "rewind" or key = "fastforward" then
            pages = 1
            if key = "rewind" then pages = -1
            m.oList.jumpToItem = u_pageIndex(m.oList.itemFocused, pages, 8, m.list.Count())
        end if
        return true
    end if
    if m.guide.visible then
        if key = "back" or key = "left" or key = "right" then
            pv_closePanels()
            if m.mode = "live" then pv_showBanner()
        end if
        return true
    end if
    if key = "back" then
        if m.info.visible then
            pv_toggleInfo()
            return true
        end if
        if m.mode <> "live" and not m.errorShown then return pv_vodKey(key)
        pv_close()
        return true
    end if
    if key = "options" then
        pv_optionsMenu()
        return true
    end if
    if m.errorShown then
        if key = "OK" or key = "play" then
            pv_retry()
        else if (key = "up" or key = "down") and m.list.Count() > 1 and m.kind = "live" then
            pv_zap(live_zapStep(key))
        end if
        return true
    end if
    if m.mode = "live" then
        if key = "up" or key = "down" then
            pv_zap(live_zapStep(key))
        else if key = "OK" then
            pv_toggleBanner()
        else if key = "left" then
            pv_openOverlay()
        else if key = "right" then
            pv_openGuide()
        else if key = "replay" then
            pv_lastChannel()
        else if key = "play" then
            pv_togglePause()
        end if
        return true
    end if
    ' VOD and catch-up: the player's own controls (Up/Down from catch-up zap back to live TV).
    if m.mode = "catchup" and key = "down" and not m.vodBar.visible then
        pv_zap(live_zapStep(key))
        return true
    end if
    return pv_vodKey(key)
end function
