' GuideScreen (owner: guide). See GuideScreen.xml for what it shows and its keys. Prefix gs_; the
' guide's user-facing text is gd_t / gd_f at the end of this file.
'
' State: m.source, m.groups ([{ kind: "group" | "fav" | "recent", name, index?, refs? }]),
' m.groupIdx, m.channels (the group's Channels), m.focusRow / m.rowTop (absolute row of focus and
' of the first visible row), m.viewStart (first visible second; the view spans m.span),
' m.focusTime (the time focus sits on: the focused cell is the one holding it), m.progs
' ({ channelId: [Programme] } for the loaded span m.loadFrom..m.loadTo).
'
' Loading: a range request with fetch false gets what is cached for the visible rows at once;
' channels left out of its answer queue up (m.fetchQueue) and are fetched one request at a time,
' skipping rows that scrolled away, so a provider never sees more than one guide request from us.

sub init()
    m.title = m.top.findNode("title")
    m.context = m.top.findNode("context")
    m.clock = m.top.findNode("clock")
    m.status = m.top.findNode("status")
    m.statusBar = m.top.findNode("statusBar")
    m.dTitle = m.top.findNode("dTitle")
    m.dMeta = m.top.findNode("dMeta")
    m.dBar = m.top.findNode("dBar")
    m.dDesc = m.top.findNode("dDesc")
    m.groupsTitle = m.top.findNode("groupsTitle")
    m.groupsList = m.top.findNode("groups")
    m.grid = m.top.findNode("grid")
    m.dayLabel = m.top.findNode("dayLabel")
    m.ruler = m.top.findNode("ruler")
    m.rulerLine = m.top.findNode("rulerLine")
    m.rowsGroup = m.top.findNode("rows")
    m.nowLine = m.top.findNode("nowLine")
    m.nowCap = m.top.findNode("nowCap")
    m.gridFocus = m.top.findNode("gridFocus")
    m.spinner = m.top.findNode("spinner")
    m.empty = m.top.findNode("empty")
    m.clockTimer = m.top.findNode("clockTimer")
    m.loadTimer = m.top.findNode("loadTimer")
    m.groupTimer = m.top.findNode("groupTimer")

    ' Layout (px): groups column, then the channel column and the time area up to contentRight.
    lay = th_layout()
    m.gridX = 496
    m.chanW = 288
    m.timeX = m.gridX + m.chanW + 8
    m.timeW = lay.contentRight - m.timeX
    m.rulerY = 300
    m.rowsY = 352
    m.rowH = 86
    m.cellH = 80
    m.rowsN = 7
    m.span = 4 * epg_slot()
    m.pxPerSec = m.timeW / m.span

    gs_style()
    m.rows = []
    for i = 0 to m.rowsN - 1
        row = m.rowsGroup.createChild("GuideRow")
        row.chanW = m.chanW
        row.rowH = m.cellH
        row.translation = [0, i * m.rowH]
        row.visible = false
        m.rows.Push(row)
    end for
    m.rulerLabels = []
    m.rulerTicks = []
    for k = 0 to 3
        label = m.ruler.createChild("Label")
        th_font(label, "caption", true)
        label.height = 44
        label.vertAlign = "center"
        label.translation = [k * m.timeW / 4 + 10, 0]
        m.rulerLabels.Push(label)
        tick = m.ruler.createChild("Rectangle")
        tick.width = 2
        tick.height = 14
        tick.translation = [k * m.timeW / 4, 34]
        m.rulerTicks.Push(tick)
    end for

    m.groupsList.observeField("itemFocused", "gs_onGroupFocused")
    m.groupsList.observeField("itemSelected", "gs_onGroupSelected")
    m.empty.observeField("action", "gs_onEmptyAction")
    m.clockTimer.observeField("fire", "gs_onClock")
    m.loadTimer.observeField("fire", "gs_loadVisible")
    m.groupTimer.observeField("fire", "gs_onGroupTimer")
    m.top.observeField("focusedChild", "gs_onFocusChange")

    m.started = false
    m.area = "none"
    m.source = invalid
    m.groups = invalid
    m.groupIdx = -1
    m.channels = []
    m.chanIndex = {}
    m.virtualCache = {}
    m.emptyAction = ""
    m.ingesting = false
    m.ingestReq = ""
    m.groupsReq = ""
    m.itemsReq = ""
    m.scan = invalid
    m.focusGridWhenLoaded = false
    m.pendingFocus = invalid
    m.realGroups = []
    m.statusShown = false
    m.statusClear = 0
    m.groupsInterrupted = false
    m.channelsInterrupted = false
    gs_resetLoads()
    gs_setNow()
    m.viewStart = epg_slotFloor(m.now, m.tz)
    m.focusTime = m.now
    gs_resetSpan()
    gs_hints()
end sub

sub gs_style()
    c = th_colors()
    th_font(m.title, "headline", true)
    m.title.color = c.fg
    m.title.text = str_t("nav.guide")
    titleW = m.title.boundingRect().width
    if titleW < 100 then titleW = 140
    m.context.translation = [208 + titleW + 24, 62]
    th_font(m.context, "body", false)
    m.context.color = c.fgMuted
    th_font(m.clock, "title", true)
    m.clock.color = c.fg
    th_font(m.status, "caption", false)
    m.status.color = c.fgMuted
    th_font(m.dTitle, "title", true)
    m.dTitle.color = c.fg
    th_font(m.dMeta, "body", false)
    m.dMeta.color = c.fgMuted
    th_font(m.dDesc, "body", false)
    m.dDesc.color = c.fgSubtle
    th_font(m.groupsTitle, "caption", true)
    m.groupsTitle.color = c.fgSubtle
    m.groupsTitle.text = UCase(gd_t("guide.groups"))
    th_font(m.dayLabel, "caption", true)
    m.dayLabel.color = c.fg
    m.rulerLine.color = c.edge
    m.nowLine.color = c.live
    m.nowCap.color = c.live
    m.groupsList.font = "font:MediumSystemFont"
    m.groupsList.font.size = th_fontSize("body")
    m.groupsList.focusedFont = "font:MediumBoldSystemFont"
    m.groupsList.focusedFont.size = th_fontSize("body")
    m.groupsList.color = c.fgMuted
    m.groupsList.focusedColor = c.accentFg
    m.groupsList.focusBitmapBlendColor = c.accent
    m.groupsList.focusFootprintBlendColor = c.selected
end sub

' ---- screen interface ----------------------------------------------------------------------------

sub onShow(params as object)
    gs_setNow()
    gs_observeGlobals(true)
    m.clockTimer.control = "start"
    if u_bool(params.returning) and m.started then
        if u_str(params.from) = "player" then gs_focusPlayed(u_aa(params.result))
        gs_resume()
        return
    end if
    m.started = true
    gs_start(u_aa(params))
end sub

sub onHide()
    m.groupsInterrupted = m.groupsReq <> ""
    m.channelsInterrupted = m.itemsReq <> "" or m.scan <> invalid
    m.clockTimer.control = "stop"
    m.loadTimer.control = "stop"
    m.groupTimer.control = "stop"
    gs_observeGlobals(false)
    gs_cancelAll()
end sub

sub gs_observeGlobals(on as boolean)
    if m.global = invalid then return
    for each f in [["epgProgress", "gs_onEpgProgress"], ["storeChanged", "gs_onStoreChanged"], ["sourcesChanged", "gs_onSourcesChanged"]]
        if m.global.hasField(f[0]) then
            if on then
                m.global.observeFieldScoped(f[0], f[1])
            else
                m.global.unobserveFieldScoped(f[0])
            end if
        end if
    end for
end sub

' Focus on the screen root moves to the area in use.
sub gs_onFocusChange()
    if m.top.hasFocus() then
        gs_focusArea(m.area)
    else
        gs_syncArea()
    end if
end sub

' m.area follows where focus really is: focus coming back from the rail or a dialog lands on the
' node remembered then, which may not be the area m.area names.
sub gs_syncArea()
    real = ""
    if m.gridFocus.hasFocus() then
        real = "grid"
    else if m.groupsList.hasFocus() then
        real = "groups"
    else if m.empty.isInFocusChain() then
        real = "empty"
    end if
    if real = "" or real = m.area then return
    m.area = real
    gs_drawFocusRow()
    gs_detail()
    gs_hints()
end sub

sub gs_focusArea(area as string)
    if area = "grid" and m.channels.Count() = 0 then area = "groups"
    if area = "groups" and (m.groups = invalid or m.groups.Count() = 0) then area = "empty"
    if area = "empty" and not m.empty.visible then area = "none"
    m.area = area
    ' Only while focus is on this screen: never take it from the rail or a dialog. When focus comes
    ' back to the screen root, the focusedChild observer lands it on m.area.
    if m.top.isInFocusChain() then
        if area = "grid" then
            m.gridFocus.setFocus(true)
        else if area = "groups" then
            m.groupsList.setFocus(true)
        else if area = "empty" then
            m.empty.setFocus(true)
        else if not m.top.hasFocus() then
            m.top.setFocus(true)
        end if
    end if
    gs_drawFocusRow()
    gs_detail()
    gs_hints()
end sub

' ---- start, source, groups -----------------------------------------------------------------------

sub gs_start(params as object)
    gs_cancelAll()
    m.groups = invalid
    m.channels = []
    m.chanIndex = {}
    m.groupIdx = -1
    m.virtualCache = {}
    m.source = gs_pickSource(params)
    m.pendingFocus = invalid
    ref = mdl_parseRef(params.channelRef)
    if ref <> invalid and m.source <> invalid and ref.sourceId = m.source.id then m.pendingFocus = ref.id
    gs_drawAll()
    if m.source = invalid then
        gs_header()
        gs_showEmpty("sources", gd_t("guide.noSources.title"), gd_t("guide.noSources.body"), gd_t("guide.noSources.action"))
        return
    end if
    gs_header()
    gs_loadGroups()
    gs_startIngest(false)
end sub

' The source to show: params.sourceId, the channelRef's source, the one picked last time, else the
' first with live channels.
function gs_pickSource(params as object) as dynamic
    sources = st_sources()
    if sources.Count() = 0 then return invalid
    want = u_str(params.sourceId)
    ref = mdl_parseRef(params.channelRef)
    if want = "" and ref <> invalid then want = ref.sourceId
    if want = "" then want = u_str(st_getSetting("guideSource"))
    for each s in sources
        if s.id = want then return s
    end for
    for each s in sources
        if u_num(u_aa(s.counts).live) <> 0 then return s
    end for
    return sources[0]
end function

' Sources worth offering in "Change source".
function gs_liveSources() as object
    out = []
    for each s in st_sources()
        if u_num(u_aa(s.counts).live) <> 0 or u_num(s.lastSync) = 0 then out.Push(s)
    end for
    return out
end function

' The source as the guide worker sees it (with the Xtream xmltv.php switch).
function gs_epgSource() as object
    return u_merge(m.source, { xtreamXmltv: u_bool(st_getSetting("xtreamXmltv")) })
end function

function gs_hasXmltv() as boolean
    if m.source = invalid then return false
    return epg_xmltvUrls(gs_epgSource()).Count() > 0
end function

sub gs_loadGroups()
    gs_hideEmpty()
    gs_busy(gd_t("guide.loadingChannels"))
    m.groupsReq = cat_send("groups", { sourceId: m.source.id, kind: "live" }, m.top, "onGroups")
end sub

sub onGroups(res as object)
    if res.reqId <> m.groupsReq then return
    m.groupsReq = ""
    gs_busy("")
    if not res.ok then
        gs_showEmpty("retryGroups", gd_t("guide.error.title"), str_errorOf(res.error), str_t("common.retry"))
        return
    end if
    ' Parental Hide mode and hidden groups apply here as in Live TV.
    real = par_filterGroups(u_arr(res.data), m.source.id, "live")
    m.realGroups = real
    list = []
    favRefs = gs_refsFor(st_newestFirst(st_list("favorites")))
    if favRefs.Count() > 0 then list.Push({ kind: "fav", name: gd_t("guide.favorites"), refs: favRefs })
    recentRefs = gs_refsFor(st_history())
    if recentRefs.Count() > 0 then list.Push({ kind: "recent", name: gd_t("guide.recent"), refs: recentRefs })
    for each g in real
        list.Push({ kind: "group", name: u_text(g.name), index: u_num(g.index), count: u_num(g.count) })
    end for
    if real.Count() = 0 then
        m.groups = []
        gs_setGroupList()
        gs_showEmpty("source", gd_t("guide.noChannels.title"), gd_f("guide.noChannels.body", { name: m.source.name }), gd_t("guide.menu.source"))
        return
    end if
    m.groups = list
    gs_setGroupList()
    if m.pendingFocus <> invalid then
        gs_startScan("find", { want: m.pendingFocus })
    else
        gs_selectGroup(0, true)
    end if
end sub

' The ids, in order, of the live entries of this source in a Store list (newest first).
function gs_refsFor(entries as object) as object
    out = []
    prefix = m.source.id + "|live|"
    for each e in entries
        r = u_str(u_aa(e).r)
        if u_startsWith(r, prefix) then out.Push(Mid(r, Len(prefix) + 1))
    end for
    return out
end function

sub gs_setGroupList()
    content = CreateObject("roSGNode", "ContentNode")
    for each g in m.groups
        item = content.createChild("ContentNode")
        item.title = "  " + g.name
    end for
    m.groupsList.content = content
    if m.groupIdx >= 0 then m.groupsList.jumpToItem = m.groupIdx
end sub

sub gs_onGroupFocused()
    gs_syncArea()
    if m.area <> "groups" then return
    i = m.groupsList.itemFocused
    if i < 0 or i = m.groupIdx then
        m.groupTimer.control = "stop"
        gs_detail()
        return
    end if
    gs_detail()
    m.groupTimer.control = "stop"
    m.groupTimer.control = "start"
end sub

sub gs_onGroupTimer()
    gs_syncArea()
    i = m.groupsList.itemFocused
    if m.area = "groups" and i >= 0 and i <> m.groupIdx then gs_selectGroup(i, false)
end sub

sub gs_onGroupSelected()
    i = m.groupsList.itemSelected
    if i < 0 or m.groups = invalid or i >= m.groups.Count() then return
    m.groupTimer.control = "stop"
    if i <> m.groupIdx then
        gs_selectGroup(i, true)
    else if m.channels.Count() > 0 then
        gs_focusArea("grid")
    else if m.emptyAction = "retryGroup" then
        ' This group failed to load: OK on it tries again.
        gs_selectGroup(i, true)
    end if
end sub

' Loads a group's channels. focusGrid moves focus into the grid once they are there.
sub gs_selectGroup(i as integer, focusGrid as boolean)
    if m.groups = invalid or i < 0 or i >= m.groups.Count() then return
    gs_cancelLoads()
    gs_cancelChannelLoads()
    m.groupIdx = i
    m.focusGridWhenLoaded = focusGrid
    m.channels = []
    m.chanIndex = {}
    m.focusRow = 0
    m.rowTop = 0
    gs_hideEmpty()
    gs_drawAll()
    gs_header()
    g = m.groups[i]
    if g.kind = "group" then
        gs_busy(gd_t("guide.loadingChannels"))
        m.itemsReq = cat_send("items", { sourceId: m.source.id, kind: "live", groupIndex: g.index }, m.top, "onItems")
    else if type(m.virtualCache.Lookup(g.kind)) = "roArray" then
        gs_setChannels(m.virtualCache[g.kind], 0)
    else
        gs_startScan(g.kind, { refs: g.refs })
    end if
end sub

sub onItems(res as object)
    if res.reqId <> m.itemsReq then return
    m.itemsReq = ""
    gs_busy("")
    if not res.ok then
        gs_showEmpty("retryGroup", gd_t("guide.error.title"), str_errorOf(res.error), str_t("common.retry"))
        return
    end if
    g = m.groups[m.groupIdx]
    gs_setChannels(par_filterItems(u_arr(res.data), m.source.id, "live", u_text(g.name)), 0)
end sub

' Favorites / Recently watched (kind "fav" | "recent", args.refs) and "find" (args.want: a channel
' id to open on) look the channels up through the catalog's itemsByRef (its search index); "find"
' then reads the group the channel is in. Channels of groups this guide doesn't list (hidden by
' parental controls) are left out.
sub gs_startScan(kind as string, args as object)
    ids = args.refs
    if kind = "find" then ids = [args.want]
    m.scan = { kind: kind, refs: args.refs, found: {}, foundGroup: -1, foundItems: invalid, req: "", phase: "refs" }
    gs_busy(gd_t("guide.finding"))
    m.scan.req = cat_send("itemsByRef", { sourceId: m.source.id, kind: "live", ids: ids }, m.top, "onScanItems")
end sub

' The position in m.realGroups of the group file `groupIndex`, or -1 when this guide hides it.
function gs_realGroupPos(groupIndex as integer) as integer
    for i = 0 to m.realGroups.Count() - 1
        if u_num(m.realGroups[i].index) = groupIndex then return i
    end for
    return -1
end function

sub onScanItems(res as object)
    s = m.scan
    if s = invalid or res.reqId <> s.req then return
    s.req = ""
    if s.phase = "group" then
        if res.ok then s.foundItems = u_arr(res.data)
        if s.foundItems = invalid then s.foundGroup = -1
        gs_scanDone()
        return
    end if
    if not res.ok and s.kind <> "find" then
        ' A catalog error is not "your channels are gone": say what failed and offer Retry, and
        ' cache nothing.
        m.scan = invalid
        gs_showEmpty("retryGroup", gd_t("guide.error.title"), str_errorOf(res.error), str_t("common.retry"))
        return
    end if
    if res.ok then
        for each hit in u_arr(res.data)
            item = u_aa(hit.item)
            gi = u_num(hit.groupIndex)
            at = gs_realGroupPos(gi)
            if at >= 0 and not par_isHidden(mdl_ref(m.source.id, "live", u_text(item.id)), u_text(m.realGroups[at].name)) then
                s.found[u_text(item.id)] = item
                if s.kind = "find" and s.foundGroup < 0 then s.foundGroup = at
            end if
        end for
    end if
    if s.kind = "find" and s.foundGroup >= 0 then
        ' The channel's whole group, so the guide opens on it.
        s.phase = "group"
        g = m.realGroups[s.foundGroup]
        s.req = cat_send("items", { sourceId: m.source.id, kind: "live", groupIndex: u_num(g.index) }, m.top, "onScanItems")
        return
    end if
    gs_scanDone()
end sub

sub gs_scanDone()
    s = m.scan
    m.scan = invalid
    gs_busy("")
    if s.kind = "find" then
        target = m.pendingFocus
        m.pendingFocus = invalid
        if s.foundGroup < 0 then
            gs_selectGroup(0, true)
            return
        end if
        ' The group's row in the list: after the virtual groups.
        offset = 0
        for each g in m.groups
            if g.kind <> "group" then offset = offset + 1
        end for
        m.groupIdx = s.foundGroup + offset
        m.groupsList.jumpToItem = m.groupIdx
        m.focusGridWhenLoaded = true
        gs_header()
        items = par_filterItems(s.foundItems, m.source.id, "live", u_text(m.realGroups[s.foundGroup].name))
        index = 0
        for i = 0 to items.Count() - 1
            if u_text(items[i].id) = target then index = i
        end for
        gs_setChannels(items, index)
        return
    end if
    list = []
    for each id in s.refs
        item = s.found.Lookup(id)
        if type(item) = "roAssociativeArray" then list.Push(item)
    end for
    m.virtualCache[s.kind] = list
    gs_setChannels(list, 0)
end sub

' The group's channels are here: reset the rows and view, then load the visible rows' guide.
sub gs_setChannels(list as object, focusIndex as integer)
    m.channels = list
    m.chanIndex = {}
    for i = 0 to list.Count() - 1
        m.chanIndex[u_text(list[i].id)] = i
    end for
    gs_resetLoads()
    m.focusRow = u_clamp(focusIndex, 0, list.Count() - 1)
    if m.focusRow < 0 then m.focusRow = 0
    m.rowTop = epg_scrollTop(m.focusRow, 0, m.rowsN, list.Count())
    gs_goNow(false)
    if list.Count() = 0 then
        g = m.groups[m.groupIdx]
        if g.kind = "group" then
            gs_showEmpty("", gd_t("guide.emptyGroup.title"), gd_t("guide.emptyGroup.body"), "")
        else
            gs_showEmpty("", gd_t("guide.emptyGroup.title"), gd_f("guide.gone.body", { name: m.source.name }), "")
        end if
        if m.area <> "groups" then gs_focusArea("groups")
        return
    end if
    gs_hideEmpty()
    gs_drawAll()
    gs_loadVisible()
    if m.focusGridWhenLoaded or m.area = "none" or m.area = "empty" then gs_focusArea("grid")
    m.focusGridWhenLoaded = false
    gs_detail()
end sub

' ---- guide data ----------------------------------------------------------------------------------

sub gs_resetLoads()
    gs_cancelLoads()
    m.progs = {}
    m.asked = {}
end sub

sub gs_cancelLoads()
    if m.rangeReqs <> invalid then
        for each id in m.rangeReqs
            epg_cancel(id)
        end for
    end if
    if m.fetchReq <> invalid and m.fetchReq <> "" then epg_cancel(m.fetchReq)
    m.rangeReqs = {}
    m.fetchReq = ""
    m.fetchId = ""
    m.fetchQueue = []
    ' Channels asked for but not answered are asked again later.
    if m.asked <> invalid then
        kept = {}
        for each id in m.asked
            if m.progs.DoesExist(id) then kept[id] = true
        end for
        m.asked = kept
    end if
end sub

sub gs_cancelChannelLoads()
    if m.itemsReq <> "" then cat_cancel(m.itemsReq)
    m.itemsReq = ""
    if m.scan <> invalid and m.scan.req <> "" then cat_cancel(m.scan.req)
    m.scan = invalid
end sub

sub gs_cancelAll()
    gs_cancelLoads()
    if m.groupsReq <> "" then cat_cancel(m.groupsReq)
    m.groupsReq = ""
    gs_cancelChannelLoads()
    if m.ingestReq <> "" then epg_cancel(m.ingestReq)
    m.ingestReq = ""
end sub

' Back after the player (or anything that covered the screen): pick up whatever was interrupted.
sub gs_resume()
    if m.source = invalid then return
    m.ingesting = false
    gs_startIngest(false)
    if m.groupsInterrupted = true then
        m.groupsInterrupted = false
        gs_loadGroups()
        return
    end if
    if m.channelsInterrupted = true then
        m.channelsInterrupted = false
        gs_selectGroup(m.groupIdx, m.area = "grid")
        return
    end if
    gs_drawAll()
    gs_detail()
    gs_loadVisible()
end sub

' The span of guide data held: 6 hours before the view to 18 hours after, inside the data window.
sub gs_resetSpan()
    d = epg_dataWindow(m.now)
    m.dataMin = epg_slotFloor(d.from, m.tz) + epg_slot()
    m.dataMax = d.to
    m.loadFrom = m.viewStart - 6 * 3600
    if m.loadFrom < m.dataMin then m.loadFrom = m.dataMin
    m.loadTo = m.viewStart + 18 * 3600
    if m.loadTo > m.dataMax then m.loadTo = m.dataMax
end sub

' Moves the held span when the view nears its edge (the rows then load again).
sub gs_checkSpan()
    nearStart = m.viewStart < m.loadFrom + 3600 and m.loadFrom > m.dataMin
    nearEnd = m.viewStart + m.span > m.loadTo - 3600 and m.loadTo < m.dataMax
    if nearStart or nearEnd then
        gs_resetLoads()
        gs_resetSpan()
        gs_scheduleLoad()
    end if
end sub

sub gs_scheduleLoad()
    m.loadTimer.control = "stop"
    m.loadTimer.control = "start"
end sub

' Asks for the guide of the visible rows (and a couple either side) that isn't held yet.
sub gs_loadVisible()
    if m.source = invalid or m.channels.Count() = 0 then return
    lo = m.rowTop - 2
    if lo < 0 then lo = 0
    hi = m.rowTop + m.rowsN + 1
    if hi > m.channels.Count() - 1 then hi = m.channels.Count() - 1
    ask = []
    ids = []
    for i = lo to hi
        ch = m.channels[i]
        id = u_text(ch.id)
        if id <> "" and not m.progs.DoesExist(id) and not m.asked.DoesExist(id) then
            ask.Push(ch)
            ids.Push(id)
            m.asked[id] = true
        end if
    end for
    if ask.Count() > 0 then
        reqId = epg_send("range", { sourceId: m.source.id, channels: ask, from: m.loadFrom, to: m.loadTo, fetch: false }, m.top, "onRange")
        m.rangeReqs[reqId] = ids
    end if
    gs_pumpFetch()
end sub

sub onRange(res as object)
    ids = m.rangeReqs.Lookup(res.reqId)
    if type(ids) <> "roArray" then return
    m.rangeReqs.Delete(res.reqId)
    data = u_aa(res.data)
    for each id in ids
        list = data.Lookup(id)
        if not res.ok then
            m.progs[id] = []
        else if type(list) = "roArray" then
            m.progs[id] = list
        else
            m.fetchQueue.Push(id)
        end if
    end for
    gs_drawAll()
    gs_detail()
    if m.area = "grid" then gs_hints()
    gs_pumpFetch()
end sub

' One provider fetch at a time, for rows still on screen.
sub gs_pumpFetch()
    if m.fetchReq <> "" or m.source = invalid then return
    while m.fetchQueue.Count() > 0
        id = m.fetchQueue.Shift()
        index = -1
        if m.chanIndex.DoesExist(id) then index = m.chanIndex[id]
        if index >= m.rowTop - 1 and index <= m.rowTop + m.rowsN and not m.progs.DoesExist(id) then
            m.fetchId = id
            m.fetchReq = epg_send("range", { sourceId: m.source.id, channels: [m.channels[index]], from: m.loadFrom, to: m.loadTo, fetch: true }, m.top, "onFetched")
            return
        end if
        if not m.progs.DoesExist(id) then m.asked.Delete(id)
    end while
end sub

sub onFetched(res as object)
    if res.reqId <> m.fetchReq then return
    m.fetchReq = ""
    id = m.fetchId
    m.fetchId = ""
    list = u_aa(res.data).Lookup(id)
    if type(list) = "roArray" then
        m.progs[id] = list
    else
        m.progs[id] = []
    end if
    gs_drawChannel(id)
    gs_detail()
    if m.area = "grid" then gs_hints()
    gs_pumpFetch()
end sub

' ---- XMLTV ingest --------------------------------------------------------------------------------

sub gs_startIngest(force as boolean)
    if not gs_hasXmltv() then
        gs_setStatus("", 0, false)
        return
    end if
    if m.ingestReq <> "" then epg_cancel(m.ingestReq)
    m.ingestReq = epg_send("ingest", { sourceId: m.source.id, force: force }, m.top, "onIngest")
    if force then
        m.ingesting = true
        gs_setStatus(gd_t("guide.status.prepare"), -1, false)
        gs_drawAll()
    end if
end sub

' The answer to our ingest request. A guide that was downloaded announces itself through
' epgProgress ("done"), which reloads the rows; here only "still fresh" and failures matter.
sub onIngest(res as object)
    if res.reqId <> m.ingestReq then return
    m.ingestReq = ""
    m.ingesting = false
    if res.ok then
        if u_bool(u_aa(res.data).fresh) or u_bool(u_aa(res.data).skipped) then gs_setStatus("", 0, false)
    else
        ' The worker also reports the failure through epgProgress, which toasts it.
        gs_ingestFailed(u_str(u_aa(res.error).code), false)
    end if
    gs_drawAll()
end sub

sub gs_onEpgProgress(event as object)
    p = event.getData()
    if type(p) <> "roAssociativeArray" or m.source = invalid or u_str(p.sourceId) <> m.source.id then return
    stage = u_str(p.stage)
    if stage = "done" then
        if m.ingesting or m.statusShown then
            m.ingesting = false
            gs_setStatus(gd_t("guide.status.updated"), 0, false)
            m.statusClear = m.now + 60
        end if
        gs_resetLoads()
        gs_drawAll()
        gs_loadVisible()
        return
    end if
    if stage = "error" then
        m.ingesting = false
        gs_ingestFailed(u_str(p.code), true)
        gs_drawAll()
        return
    end if
    first = not m.ingesting
    m.ingesting = true
    if stage = "parse" then
        total = u_num(p.total)
        done = u_num(p.done)
        if total > 0 then
            pct = Int(done * 100 / total)
            gs_setStatus(gd_f("guide.status.parse", { percent: pct }), done / total, false)
        else
            gs_setStatus(gd_f("guide.status.parseBytes", { mb: done \ 1048576 }), -1, false)
        end if
    else if stage = "download" then
        gs_setStatus(gd_t("guide.status.download"), -1, false)
    else if stage = "save" then
        gs_setStatus(gd_t("guide.status.save"), -1, false)
    else
        gs_setStatus(gd_t("guide.status.prepare"), -1, false)
    end if
    if first then gs_drawAll()
end sub

' A failed guide download: the status line keeps what went wrong and what to do.
sub gs_ingestFailed(code as string, toast as boolean)
    if code = "" then code = "unknown"
    text = gd_t("guide.status.failed") + ". " + str_errorText(code)
    gs_setStatus(text, 0, true)
    m.statusClear = 0
    if toast then nav_toast(text, "error")
end sub

' The guide status line (top right): text, a fraction for the bar (-1: no bar), error colour.
sub gs_setStatus(text as string, fraction as float, isError as boolean)
    c = th_colors()
    m.status.text = text
    m.statusShown = text <> ""
    if isError then
        m.status.color = c.danger
    else
        m.status.color = c.fgMuted
    end if
    m.statusBar.visible = fraction > 0 and fraction < 1
    m.statusBar.progress = fraction
end sub

' ---- clock ---------------------------------------------------------------------------------------

sub gs_setNow()
    m.now = u_nowSec()
    m.tz = epg_tzOffset(m.now)
    m.use24h = u_str(st_getSetting("timeFormat")) = "24h"
end sub

sub gs_onClock()
    gs_setNow()
    if m.statusClear <> invalid and m.statusClear > 0 and m.now >= m.statusClear then
        m.statusClear = 0
        gs_setStatus("", 0, false)
    end if
    d = epg_dataWindow(m.now)
    m.dataMin = epg_slotFloor(d.from, m.tz) + epg_slot()
    m.dataMax = d.to
    gs_drawAll()
    gs_detail()
end sub

' ---- drawing -------------------------------------------------------------------------------------

sub gs_header()
    m.clock.text = u_clockText(m.now, m.use24h)
    parts = []
    if m.source <> invalid then parts.Push(m.source.name)
    if m.groups <> invalid and m.groupIdx >= 0 and m.groupIdx < m.groups.Count() then parts.Push(m.groups[m.groupIdx].name)
    m.context.text = u_join(parts, "  " + Chr(183) + "  ")
end sub

sub gs_drawAll()
    gs_header()
    gs_drawRuler()
    for i = 0 to m.rowsN - 1
        gs_drawRow(i)
    end for
end sub

sub gs_drawChannel(id as string)
    if not m.chanIndex.DoesExist(id) then return
    i = m.chanIndex[id] - m.rowTop
    if i >= 0 and i < m.rowsN then gs_drawRow(i)
end sub

sub gs_drawFocusRow()
    if m.channels.Count() = 0 then return
    i = m.focusRow - m.rowTop
    if i >= 0 and i < m.rowsN then gs_drawRow(i)
end sub

sub gs_drawRuler()
    c = th_colors()
    showGrid = m.channels.Count() > 0
    m.ruler.visible = showGrid
    m.dayLabel.visible = showGrid
    m.rulerLine.visible = showGrid
    m.dayLabel.text = u_dayText(m.viewStart, m.now)
    for k = 0 to 3
        t = m.viewStart + k * epg_slot()
        m.rulerLabels[k].text = u_clockText(t, m.use24h)
        if t + epg_slot() <= m.now then
            m.rulerLabels[k].color = c.fgSubtle
        else
            m.rulerLabels[k].color = c.fg
        end if
        m.rulerTicks[k].color = c.edge
    end for
    visibleRows = m.channels.Count() - m.rowTop
    if visibleRows > m.rowsN then visibleRows = m.rowsN
    inView = m.now >= m.viewStart and m.now < m.viewStart + m.span
    m.nowLine.visible = showGrid and inView
    m.nowCap.visible = m.nowLine.visible
    if inView then
        x = m.timeX + (m.now - m.viewStart) * m.pxPerSec
        m.nowLine.translation = [x - 1, m.rulerY + 30]
        m.nowLine.height = (m.rowsY - m.rulerY - 30) + visibleRows * m.rowH - (m.rowH - m.cellH)
        m.nowCap.translation = [x - 6, m.rulerY + 24]
    end if
end sub

' Draws visible row i: its channel and the cells of the view.
sub gs_drawRow(i as integer)
    row = m.rows[i]
    index = m.rowTop + i
    if index < 0 or index >= m.channels.Count() then
        row.visible = false
        return
    end if
    ch = m.channels[index]
    id = u_text(ch.id)
    row.visible = true
    num = ""
    if u_num(ch.num) > 0 then num = u_num(ch.num).ToStr()
    row.channel = { num: num, name: u_text(ch.name), logo: u_text(ch.logo), fav: st_isFavorite(mdl_ref(m.source.id, "live", id)) }
    isFocusRow = index = m.focusRow and m.area = "grid"
    row.rowFocused = isFocusRow

    list = invalid
    if m.progs.DoesExist(id) then list = m.progs[id]
    viewEnd = m.viewStart + m.span
    cells = epg_cells(list, m.viewStart, viewEnd, m.tz)
    emptyState = "none"
    emptyTitle = gd_t("guide.noInfo")
    if list = invalid or (m.ingesting and list.Count() = 0) then
        emptyState = "loading"
        emptyTitle = gd_t("guide.loading")
    end if
    out = []
    for each cell in cells
        d = {
            x: (cell.s - m.viewStart) * m.pxPerSec,
            w: (cell.e - cell.s) * m.pxPerSec,
            focused: isFocusRow and cell.s <= m.focusTime and m.focusTime < cell.e,
            progress: 0,
            catchup: false
        }
        p = cell.p
        if p = invalid then
            d.title = emptyTitle
            d.time = ""
            d.state = emptyState
        else
            d.title = gs_titleOf(p)
            d.time = gs_rangeText(p)
            d.state = epg_when(p, m.now)
            if d.state = "now" then d.progress = epg_progress(p, m.now)
            if d.state <> "future" then d.catchup = epg_canCatchUp(ch, p, m.now)
        end if
        out.Push(d)
    end for
    row.cells = out
end sub

function gs_titleOf(p as object) as string
    t = u_str(p.title)
    if t = "" then t = gd_t("guide.untitled")
    return t
end function

' "9:00 - 9:30 PM" style range: the clock texts of start and stop.
function gs_rangeText(p as object) as string
    return u_clockText(p.start, m.use24h) + " " + Chr(8211) + " " + u_clockText(p.stop, m.use24h)
end function

' ---- focus and the detail strip ------------------------------------------------------------------

function gs_focusChannel() as dynamic
    if m.focusRow < 0 or m.focusRow >= m.channels.Count() then return invalid
    return m.channels[m.focusRow]
end function

' The cells of the focused row over the held span (navigation works on these).
function gs_spanCells(ch as object) as object
    list = invalid
    id = u_text(ch.id)
    if m.progs.DoesExist(id) then list = m.progs[id]
    return epg_cells(list, m.loadFrom, m.loadTo, m.tz)
end function

' The focused cell { s, e, p } or invalid.
function gs_focusCell() as dynamic
    ch = gs_focusChannel()
    if ch = invalid then return invalid
    cells = gs_spanCells(ch)
    i = epg_cellAt(cells, m.focusTime)
    if i < 0 then return invalid
    return cells[i]
end function

sub gs_detail()
    c = th_colors()
    m.dBar.visible = false
    m.dTitle.color = c.fg
    if m.area = "groups" and m.groups <> invalid then
        i = m.groupsList.itemFocused
        if i < 0 or i >= m.groups.Count() then i = m.groupIdx
        if i >= 0 and i < m.groups.Count() then
            g = m.groups[i]
            m.dTitle.text = g.name
            if g.kind = "group" and u_num(g.count) < 0 then
                ' A group fetched on demand: its size is known once it is opened.
                m.dMeta.text = ""
            else if g.kind = "group" then
                m.dMeta.text = gd_f("guide.channels", { count: u_num(g.count) })
            else
                m.dMeta.text = gd_f("guide.channels", { count: g.refs.Count() })
            end if
            m.dDesc.text = gd_t("guide.groupHint")
            return
        end if
    end if
    ch = gs_focusChannel()
    cell = gs_focusCell()
    if ch = invalid or cell = invalid or m.area = "empty" then
        m.dTitle.text = ""
        m.dMeta.text = ""
        m.dDesc.text = ""
        return
    end if
    p = cell.p
    if p = invalid then
        m.dTitle.text = u_text(ch.name)
        loaded = m.progs.DoesExist(u_text(ch.id))
        if loaded and not m.ingesting then
            m.dMeta.text = gd_t("guide.noData")
        else
            m.dMeta.text = gd_t("guide.loadingData")
        end if
        m.dDesc.text = gd_t("guide.gapHint")
        return
    end if
    m.dTitle.text = gs_titleOf(p)
    parts = []
    if u_localDay(p.start) <> u_localDay(m.now) then parts.Push(u_dayText(p.start, m.now))
    parts.Push(gs_rangeText(p))
    parts.Push(u_durationText(p.stop - p.start))
    when = epg_when(p, m.now)
    if when = "now" then
        parts.Push(gd_f("guide.left", { time: u_durationText(p.stop - m.now) }))
        m.dBar.progress = epg_progress(p, m.now)
        m.dBar.visible = true
    else if when = "future" then
        parts.Push(gd_f("guide.startsIn", { time: u_durationText(p.start - m.now) }))
    else
        parts.Push(gd_t("guide.ended"))
    end if
    if when <> "future" and epg_canCatchUp(ch, p, m.now) then parts.Push(gd_t("guide.catchup"))
    parts.Push(u_text(ch.name))
    m.dMeta.text = u_join(parts, "  " + Chr(183) + "  ")
    m.dDesc.text = u_str(p.desc)
end sub

' The key hint footer for the area in use; OK's label follows the focused programme.
sub gs_hints()
    hints = []
    if m.area = "grid" then
        okLabel = gd_t("guide.hint.watch")
        cell = gs_focusCell()
        ch = gs_focusChannel()
        if cell <> invalid and cell.p <> invalid and ch <> invalid then
            when = epg_when(cell.p, m.now)
            if when = "past" then
                if epg_canCatchUp(ch, cell.p, m.now) then
                    okLabel = gd_t("guide.hint.catchup")
                else
                    okLabel = gd_t("guide.hint.details")
                end if
            else if when = "future" then
                okLabel = gd_t("guide.hint.details")
            end if
        end if
        hints.Push(nav_hint(str_t("hint.ok"), okLabel))
        hints.Push(nav_hint(str_t("hint.play"), gd_t("guide.hint.live")))
        hints.Push(nav_hint(str_t("hint.options"), gd_t("guide.hint.options")))
        hints.Push(nav_hint(str_t("hint.revfwd"), gd_t("guide.hint.day")))
        hints.Push(nav_hint(gd_t("guide.key.replay"), gd_t("guide.hint.now")))
        hints.Push(nav_hint(str_t("hint.back"), gd_t("guide.hint.groups")))
    else if m.area = "groups" then
        hints.Push(nav_hint(str_t("hint.ok"), str_t("hint.open")))
        hints.Push(nav_hint(str_t("hint.right"), gd_t("guide.hint.guide")))
        hints.Push(nav_hint(str_t("hint.options"), gd_t("guide.hint.options")))
        hints.Push(nav_hint(str_t("hint.left"), str_t("hint.menu")))
        hints.Push(nav_hint(str_t("hint.back"), str_t("nav.home")))
    else
        if m.empty.visible and m.empty.actionLabel <> "" then hints.Push(nav_hint(str_t("hint.ok"), m.empty.actionLabel))
        if m.groups <> invalid and m.groups.Count() > 0 then
            hints.Push(nav_hint(str_t("hint.left"), gd_t("guide.hint.groups")))
        else
            hints.Push(nav_hint(str_t("hint.left"), str_t("hint.menu")))
            hints.Push(nav_hint(str_t("hint.back"), str_t("nav.home")))
        end if
    end if
    m.top.hints = hints
end sub

' Focus follows the channel the player ended on (it may have zapped).
sub gs_focusPlayed(result as object)
    item = u_aa(result.item)
    id = u_text(item.id)
    if id = "" or not m.chanIndex.DoesExist(id) then return
    index = m.chanIndex[id]
    if index = m.focusRow then return
    m.focusRow = index
    m.rowTop = epg_scrollTop(index, m.rowTop, m.rowsN, m.channels.Count())
    gs_goNow(false)
end sub

' ---- keys ----------------------------------------------------------------------------------------

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    gs_syncArea()
    if m.area = "grid" then return gs_gridKey(key)
    if m.area = "groups" then
        if key = "right" then
            if m.channels.Count() > 0 then
                if m.groupsList.itemFocused <> m.groupIdx and m.groupsList.itemFocused >= 0 then
                    gs_selectGroup(m.groupsList.itemFocused, true)
                else
                    gs_focusArea("grid")
                end if
            else if m.itemsReq <> "" or m.scan <> invalid then
                m.focusGridWhenLoaded = true
            else if gs_emptyHasAction() then
                ' The group failed or is empty with an action (Retry): its button.
                gs_focusArea("empty")
            end if
            return true
        end if
        if key = "options" then
            gs_showMenu(false)
            return true
        end if
        return false
    end if
    if key = "options" and m.source <> invalid then
        gs_showMenu(false)
        return true
    end if
    if m.area = "empty" and (key = "left" or key = "back") and m.groups <> invalid and m.groups.Count() > 0 then
        gs_focusArea("groups")
        return true
    end if
    return false
end function

function gs_emptyHasAction() as boolean
    return m.empty.visible and m.emptyAction <> "" and m.empty.actionLabel <> ""
end function

function gs_gridKey(key as string) as boolean
    if key = "up" then
        gs_moveRow(-1)
    else if key = "down" then
        gs_moveRow(1)
    else if key = "left" then
        gs_moveCell(-1)
    else if key = "right" then
        gs_moveCell(1)
    else if key = "OK" then
        gs_activate(false)
    else if key = "play" then
        gs_activate(true)
    else if key = "rewind" then
        gs_jumpDay(-1)
    else if key = "fastforward" then
        gs_jumpDay(1)
    else if key = "replay" or key = "instantreplay" then
        gs_goNow(true)
    else if key = "options" then
        gs_showMenu(true)
    else if key = "back" then
        gs_focusArea("groups")
    else
        return false
    end if
    return true
end function

sub gs_moveRow(delta as integer)
    count = m.channels.Count()
    if count = 0 then return
    target = u_clamp(m.focusRow + delta, 0, count - 1)
    if target = m.focusRow then return
    oldTop = m.rowTop
    oldRow = m.focusRow - m.rowTop
    m.focusRow = target
    m.rowTop = epg_scrollTop(target, m.rowTop, m.rowsN, count)
    if m.rowTop <> oldTop then
        gs_drawAll()
        gs_scheduleLoad()
    else
        gs_drawRow(oldRow)
        gs_drawRow(m.focusRow - m.rowTop)
    end if
    gs_detail()
    gs_hints()
end sub

sub gs_moveCell(delta as integer)
    ch = gs_focusChannel()
    if ch = invalid then return
    cells = gs_spanCells(ch)
    i = epg_cellAt(cells, m.focusTime)
    j = i + delta
    if j < 0 then
        ' The start of the guide: Left goes on to the groups.
        gs_focusArea("groups")
        return
    end if
    if j >= cells.Count() then
        nav_toast(gd_t("guide.endOfGuide"), "info")
        return
    end if
    target = cells[j]
    maxStart = epg_slotFloor(m.dataMax, m.tz) - m.span + epg_slot()
    m.viewStart = epg_followView(m.viewStart, m.span, target.s, target.e, m.dataMin, maxStart, m.tz)
    m.focusTime = target.s
    if m.focusTime < m.viewStart then m.focusTime = m.viewStart
    gs_afterTimeMove()
end sub

' Rew/FF: the same time a day earlier or later, inside the guide's days.
sub gs_jumpDay(direction as integer)
    maxStart = epg_slotFloor(m.dataMax, m.tz) - m.span + epg_slot()
    target = u_clamp(m.viewStart + direction * 86400, m.dataMin, maxStart)
    if target = m.viewStart then
        nav_toast(gd_t("guide.dayLimit"), "info")
        return
    end if
    shift = target - m.viewStart
    m.viewStart = target
    m.focusTime = u_clamp(m.focusTime + shift, m.viewStart, m.viewStart + m.span - 1)
    gs_afterTimeMove()
end sub

' Back to the current half hour, focus on what is on now.
sub gs_goNow(redraw as boolean)
    gs_setNow()
    oldFrom = m.loadFrom
    oldTo = m.loadTo
    m.viewStart = epg_slotFloor(m.now, m.tz)
    m.focusTime = m.now
    gs_resetSpan()
    if m.loadFrom <> oldFrom or m.loadTo <> oldTo then gs_resetLoads()
    if redraw then
        gs_afterTimeMove()
        gs_loadVisible()
    end if
end sub

sub gs_afterTimeMove()
    gs_checkSpan()
    gs_drawAll()
    gs_detail()
    gs_hints()
end sub

' OK (live=false) or Play (live=true) on the focused cell.
sub gs_activate(live as boolean)
    ch = gs_focusChannel()
    if ch = invalid then return
    cell = gs_focusCell()
    p = invalid
    if cell <> invalid then p = cell.p
    if p = invalid then
        gs_playLive(ch)
        return
    end if
    when = epg_when(p, m.now)
    if when = "past" and epg_canCatchUp(ch, p, m.now) then
        gs_playCatchUp(ch, p)
    else if live or when = "now" then
        gs_playLive(ch)
    else
        gs_showDetails(ch, p)
    end if
end sub

sub gs_playLive(ch as object)
    subtitle = ""
    nn = invalid
    id = u_text(ch.id)
    if m.progs.DoesExist(id) then nn = epg_nowNextOf(m.progs[id], m.now)
    if nn <> invalid and nn.now <> invalid then subtitle = gs_titleOf(nn.now)
    index = 0
    if m.chanIndex.DoesExist(id) then index = m.chanIndex[id]
    nav_play({ mode: "live", sourceId: m.source.id, item: ch, list: m.channels, index: index, startPosition: 0, title: u_text(ch.name), subtitle: subtitle })
end sub

' Catch-up: the programme from its start (start and duration as the catalog's streamUrl takes
' them).
sub gs_playCatchUp(ch as object, p as object)
    id = u_text(ch.id)
    index = 0
    if m.chanIndex.DoesExist(id) then index = m.chanIndex[id]
    subtitle = u_text(ch.name) + "  " + Chr(183) + "  " + u_dayText(p.start, m.now) + " " + gs_rangeText(p)
    nav_play({ mode: "catchup", sourceId: m.source.id, item: ch, list: m.channels, index: index, startPosition: 0, title: gs_titleOf(p), subtitle: subtitle, start: p.start, duration: p.stop - p.start, programme: p })
end sub

sub gs_showDetails(ch as object, p as object)
    dlg = CreateObject("roSGNode", "ConfirmDialog")
    dlg.title = gs_titleOf(p)
    lines = u_dayText(p.start, m.now) + "  " + gs_rangeText(p) + "  " + Chr(183) + "  " + u_durationText(p.stop - p.start) + "  " + Chr(183) + "  " + u_text(ch.name)
    if epg_when(p, m.now) = "past" then lines = lines + Chr(10) + gd_t("guide.noCatchup")
    if u_str(p.desc) <> "" then lines = lines + Chr(10) + u_str(p.desc)
    dlg.message = lines
    dlg.confirmLabel = gd_t("guide.dialog.watch")
    dlg.cancelLabel = str_t("common.close")
    dlg.context = { channelId: u_text(ch.id) }
    dlg.observeField("confirmed", "gs_onDetailsDone")
    nav_showDialog(dlg)
end sub

sub gs_onDetailsDone(event as object)
    if event.getData() <> true then return
    ctx = u_aa(event.getRoSGNode().context)
    id = u_str(ctx.channelId)
    if not m.chanIndex.DoesExist(id) then return
    gs_playLive(m.channels[m.chanIndex[id]])
end sub

' ---- options menu --------------------------------------------------------------------------------

sub gs_showMenu(forCell as boolean)
    items = []
    ch = invalid
    p = invalid
    if forCell then
        ch = gs_focusChannel()
        cell = gs_focusCell()
        if cell <> invalid then p = cell.p
    end if
    if ch <> invalid then
        items.Push({ id: "live", label: gd_f("guide.menu.live", { name: u_text(ch.name) }) })
        if p <> invalid and epg_canCatchUp(ch, p, m.now) then
            if epg_when(p, m.now) = "now" then
                items.Push({ id: "catchup", label: gd_t("guide.menu.startOver") })
            else
                items.Push({ id: "catchup", label: gd_t("guide.menu.catchup") })
            end if
        end if
        if p <> invalid then items.Push({ id: "details", label: gd_t("guide.menu.details") })
        if st_isFavorite(mdl_ref(m.source.id, "live", u_text(ch.id))) then
            items.Push({ id: "fav", label: gd_t("guide.menu.favRemove") })
        else
            items.Push({ id: "fav", label: gd_t("guide.menu.favAdd") })
        end if
        items.Push({ id: "now", label: gd_t("guide.menu.now") })
    end if
    if gs_hasXmltv() then items.Push({ id: "refresh", label: gd_t("guide.menu.refresh") })
    if gs_liveSources().Count() > 1 or m.source = invalid then items.Push({ id: "source", label: gd_t("guide.menu.source") })
    if items.Count() = 0 then return
    menu = CreateObject("roSGNode", "ContextMenu")
    title = str_t("nav.guide")
    if ch <> invalid then title = u_text(ch.name)
    menu.title = title
    menu.items = items
    ctx = {}
    if ch <> invalid then ctx.channelId = u_text(ch.id)
    if p <> invalid then ctx.start = p.start
    menu.context = ctx
    menu.observeField("chosen", "gs_onMenu")
    nav_showDialog(menu)
end sub

sub gs_onMenu(event as object)
    chosen = event.getData()
    if chosen = "" then return
    ctx = u_aa(event.getRoSGNode().context)
    ch = invalid
    id = u_str(ctx.channelId)
    if id <> "" and m.chanIndex.DoesExist(id) then ch = m.channels[m.chanIndex[id]]
    p = invalid
    if ch <> invalid and ctx.start <> invalid and m.progs.DoesExist(id) then
        for each q in m.progs[id]
            if q.start = ctx.start then p = q
        end for
    end if
    if chosen = "live" and ch <> invalid then
        gs_playLive(ch)
    else if chosen = "catchup" and ch <> invalid and p <> invalid then
        gs_playCatchUp(ch, p)
    else if chosen = "details" and ch <> invalid and p <> invalid then
        gs_showDetails(ch, p)
    else if chosen = "fav" and ch <> invalid then
        nowFav = st_toggleFavorite(mdl_ref(m.source.id, "live", id), u_text(ch.name))
        if nowFav then
            nav_toast(gd_f("guide.favAdded", { name: u_text(ch.name) }), "success")
        else
            nav_toast(gd_f("guide.favRemoved", { name: u_text(ch.name) }), "info")
        end if
        gs_drawChannel(id)
    else if chosen = "now" then
        gs_goNow(true)
    else if chosen = "refresh" then
        gs_startIngest(true)
    else if chosen = "source" then
        gs_showSourceMenu()
    end if
end sub

sub gs_showSourceMenu()
    items = []
    for each s in gs_liveSources()
        label = s.name
        if m.source <> invalid and s.id = m.source.id then label = label + "  " + Chr(183) + "  " + gd_t("guide.menu.current")
        items.Push({ id: s.id, label: label })
    end for
    if items.Count() = 0 then return
    menu = CreateObject("roSGNode", "ContextMenu")
    menu.title = gd_t("guide.menu.sourceTitle")
    menu.items = items
    menu.observeField("chosen", "gs_onSourceChosen")
    nav_showDialog(menu)
end sub

sub gs_onSourceChosen(event as object)
    id = event.getData()
    if id = "" or (m.source <> invalid and id = m.source.id) then return
    st_setSetting("guideSource", id)
    m.area = "none"
    gs_start({ sourceId: id })
end sub

' ---- empty and busy states -----------------------------------------------------------------------

sub gs_busy(text as string)
    m.spinner.text = text
    m.spinner.active = text <> ""
end sub

' An EmptyState over the grid. action: what its button does ("" = no button).
sub gs_showEmpty(action as string, title as string, message as string, actionLabel as string)
    gs_busy("")
    m.emptyAction = action
    m.empty.icon = "guide"
    if action = "retryGroups" or action = "retryGroup" then m.empty.icon = "alert"
    m.empty.title = title
    m.empty.message = message
    m.empty.actionLabel = actionLabel
    m.empty.visible = true
    m.grid.visible = m.channels.Count() > 0
    if actionLabel <> "" and (m.groups = invalid or m.groups.Count() = 0 or m.area = "none" or m.area = "empty") then
        gs_focusArea("empty")
    else
        gs_hints()
    end if
end sub

sub gs_hideEmpty()
    m.empty.visible = false
    m.emptyAction = ""
    m.grid.visible = true
end sub

sub gs_onEmptyAction()
    a = m.emptyAction
    if a = "sources" then
        nav_go("sources")
    else if a = "retryGroups" then
        m.area = "none"
        gs_loadGroups()
    else if a = "retryGroup" then
        gs_selectGroup(m.groupIdx, true)
    else if a = "source" then
        gs_showSourceMenu()
    end if
end sub

' ---- store and sources ---------------------------------------------------------------------------

sub gs_onStoreChanged(event as object)
    v = event.getData()
    section = u_str(u_aa(v).section)
    if section = "favorites" or section = "history" then
        m.virtualCache = {}
        gs_drawAll()
    else if section = "settings" then
        gs_setNow()
        gs_drawAll()
    end if
end sub

sub gs_onSourcesChanged()
    if m.source = invalid then
        if st_sources().Count() > 0 then gs_start({})
        return
    end if
    fresh = st_source(m.source.id)
    if fresh = invalid then
        m.area = "none"
        gs_start({})
        return
    end if
    m.source = fresh
    gs_header()
    ' A finished sync may have filled a source that had nothing to show.
    if m.empty.visible and (m.emptyAction = "retryGroups" or m.emptyAction = "source") then gs_loadGroups()
end sub

' ---- strings -------------------------------------------------------------------------------------

function gd_t(key as string) as string
    if m.gdStrings = invalid then m.gdStrings = gd_strings()
    v = m.gdStrings.Lookup(key)
    if u_isString(v) then return v
    return str_t(key)
end function

function gd_f(key as string, values as object) as string
    return str_fill(gd_t(key), values)
end function

' The guide's user-facing text (English; kept together for translation).
function gd_strings() as object
    return {
        "guide.groups": "Groups",
        "guide.favorites": "Favorites",
        "guide.recent": "Recently watched",
        "guide.loadingChannels": "Loading channels...",
        "guide.finding": "Finding your channels...",
        "guide.loading": "Loading...",
        "guide.noInfo": "No information",
        "guide.untitled": "Untitled",
        "guide.noSources.title": "No sources yet",
        "guide.noSources.body": "Add a playlist or a provider account to see its TV guide.",
        "guide.noSources.action": "Add a source",
        "guide.noChannels.title": "No live channels",
        "guide.noChannels.body": "{name} has no live TV channels. Pick another source, or refresh this one in Sources.",
        "guide.emptyGroup.title": "No channels here",
        "guide.emptyGroup.body": "This group is empty. Pick another group on the left.",
        "guide.gone.body": "These channels are no longer in {name}. Pick another group on the left.",
        "guide.error.title": "Couldn't load the channels",
        "guide.left": "{time} left",
        "guide.startsIn": "Starts in {time}",
        "guide.ended": "Ended",
        "guide.catchup": "Catch-up available",
        "guide.noCatchup": "This programme has ended, and this channel has no catch-up.",
        "guide.noData": "No guide information for this time.",
        "guide.loadingData": "Loading the guide...",
        "guide.gapHint": "Press OK to watch the channel live.",
        "guide.channels": "{count} channels",
        "guide.groupHint": "Press Right to see this group's guide.",
        "guide.status.prepare": "Preparing the guide...",
        "guide.status.download": "Downloading the guide...",
        "guide.status.parse": "Reading the guide {percent}%",
        "guide.status.parseBytes": "Reading the guide ({mb} MB)",
        "guide.status.save": "Saving the guide...",
        "guide.status.updated": "Guide updated",
        "guide.status.failed": "Guide update failed",
        "guide.endOfGuide": "That's as far ahead as the guide goes.",
        "guide.dayLimit": "The guide covers yesterday to 3 days ahead.",
        "guide.menu.live": "Watch {name} live",
        "guide.menu.startOver": "Watch from the start",
        "guide.menu.catchup": "Watch this programme",
        "guide.menu.details": "Programme details",
        "guide.menu.favAdd": "Add to favorites",
        "guide.menu.favRemove": "Remove from favorites",
        "guide.menu.now": "Jump to now",
        "guide.menu.refresh": "Refresh guide",
        "guide.menu.source": "Change source",
        "guide.menu.sourceTitle": "Show the guide of",
        "guide.menu.current": "showing",
        "guide.dialog.watch": "Watch live",
        "guide.favAdded": "{name} added to favorites",
        "guide.favRemoved": "{name} removed from favorites",
        "guide.hint.watch": "Watch",
        "guide.hint.catchup": "Catch-up",
        "guide.hint.details": "Details",
        "guide.hint.live": "Live",
        "guide.hint.options": "Options",
        "guide.hint.day": "Day",
        "guide.hint.now": "Now",
        "guide.hint.groups": "Groups",
        "guide.hint.guide": "Guide",
        "guide.key.replay": "Replay"
    }
end function
