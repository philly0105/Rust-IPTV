' LiveScreen (owner: live): Live TV. See LiveScreen.xml for the contract. Prefix ls_.
'
' Data flow: groups (catalog "groups") -> the column; a focused group opens after a short pause
' (catalog "liveList": the worker keeps the group, or resolves Favorites / Recently watched, and
' applies parental Hide and the quality filter); the list arrives a page at a time: the first rows
' at once, more in the background up to live_backgroundRows(), and past that as focus nears the
' end, so a group of tens of thousands never lands on the render thread whole. Visible rows ask
' the guide worker for now/next ("nowNext") in small batches. Nothing here touches the network:
' every provider call goes through the Catalog worker, guide data through the Epg worker.

sub init()
    m.titleLabel = m.top.findNode("title")
    m.sourceButton = m.top.findNode("sourceButton")
    m.groupsList = m.top.findNode("groups")
    m.groupsSpinner = m.top.findNode("groupsSpinner")
    m.channelsList = m.top.findNode("channels")
    m.listSpinner = m.top.findNode("listSpinner")
    m.listEmpty = m.top.findNode("listEmpty")
    m.previewBg = m.top.findNode("previewBg")
    m.video = m.top.findNode("preview")
    m.previewStrip = m.top.findNode("previewStrip")
    m.previewName = m.top.findNode("previewName")
    m.previewMsg = m.top.findNode("previewMsg")
    m.previewSpinner = m.top.findNode("previewSpinner")
    m.details = m.top.findNode("details")
    m.detLogo = m.top.findNode("detLogo")
    m.detName = m.top.findNode("detName")
    m.detMeta = m.top.findNode("detMeta")
    m.detNow = m.top.findNode("detNow")
    m.detTime = m.top.findNode("detTime")
    m.detBar = m.top.findNode("detBar")
    m.detNext = m.top.findNode("detNext")
    m.detDesc = m.top.findNode("detDesc")
    m.detHint = m.top.findNode("detHint")
    m.groupTimer = m.top.findNode("groupTimer")
    m.guideTimer = m.top.findNode("guideTimer")
    m.tickTimer = m.top.findNode("tickTimer")
    m.reloadTimer = m.top.findNode("reloadTimer")
    m.deferTimer = m.top.findNode("deferTimer")

    th_font(m.titleLabel, "headline", true)
    th_font(m.previewName, "caption", true)
    th_font(m.previewMsg, "body", false)
    th_font(m.detName, "title", true)
    th_font(m.detMeta, "caption", false)
    th_font(m.detNow, "body", true)
    th_font(m.detTime, "caption", false)
    th_font(m.detNext, "caption", false)
    th_font(m.detDesc, "caption", false)
    th_font(m.detHint, "caption", true)
    m.titleLabel.text = str_t("nav.live")
    ls_paint()

    m.video.SetCertificatesFile("common:/certs/ca-bundle.crt")
    m.video.InitClientCertificates()

    m.groupsList.observeField("itemFocused", "ls_onGroupFocused")
    m.groupsList.observeField("itemSelected", "ls_onGroupSelected")
    m.channelsList.observeField("itemFocused", "ls_onChannelFocused")
    m.channelsList.observeField("itemSelected", "ls_onChannelSelected")
    m.sourceButton.observeField("selected", "ls_onSourceButton")
    m.listEmpty.observeField("action", "ls_onEmptyAction")
    m.video.observeField("state", "ls_onPreviewState")
    m.groupTimer.observeField("fire", "ls_onGroupTimer")
    m.guideTimer.observeField("fire", "ls_askGuide")
    m.tickTimer.observeField("fire", "ls_onTick")
    m.reloadTimer.observeField("fire", "ls_reload")
    m.deferTimer.observeField("fire", "ls_runDeferred")
    m.top.observeField("focusedChild", "ls_onFocusChange")

    m.shown = false
    m.started = false
    m.sources = []
    m.sourceId = ""
    m.allGroups = []
    m.column = []
    m.groupId = ""
    m.groupName = ""
    m.items = []
    m.total = 0
    m.listKey = ""
    m.wantAt = -1
    m.indexById = {}
    m.built = 0
    m.build = invalid
    m.nowCache = {}
    m.wantGroup = ""
    m.focusId = ""
    m.focusChannels = false
    m.playOnBuild = ""
    m.reqs = { groups: "", items: "", page: "", guide: "", preview: "", sync: "" }
    m.preview = ls_noPreview()
    m.listState = ""
    m.seenSources = -1
    m.seenStore = ""
    m.savedPlace = ""
    m.use24h = false
    m.errorText = ""
    m.hintsText = ""
    m.groupIndex = -1
    m.deferred = invalid
end sub

' Runs a PIN-gated action once the PIN dialog has closed and MainScene has put focus back, so an
' action that moves focus inside this screen (opening a locked group) keeps it. Menu choices run
' straight away (MainScene leaves focus where a choice put it).
sub ls_defer(action as object)
    m.deferred = action
    m.deferTimer.control = "stop"
    m.deferTimer.control = "start"
end sub

sub ls_runDeferred()
    d = m.deferred
    m.deferred = invalid
    if d = invalid or not m.shown then return
    if d.kind = "pin" then ls_runPinAction(d.action)
end sub

sub ls_paint()
    c = th_colors()
    m.titleLabel.color = c.fg
    m.previewBg.color = c.surface
    m.previewStrip.color = c.scrim
    m.previewName.color = c.fg
    m.previewMsg.color = c.fgMuted
    m.detName.color = c.fg
    m.detMeta.color = c.fgSubtle
    m.detNow.color = c.fg
    m.detTime.color = c.fgMuted
    m.detNext.color = c.fgMuted
    m.detDesc.color = c.fgSubtle
    m.detHint.color = c.accent
end sub

' ---- screen interface --------------------------------------------------------------------------

sub onShow(params as object)
    m.shown = true
    m.use24h = u_str(st_getSetting("timeFormat")) = "24h"
    ls_paint()
    sourcesMoved = m.seenSources >= 0 and m.seenSources <> u_num(m.global.sourcesChanged)
    storeMoved = m.seenStore <> "" and m.seenStore <> ls_storeStamp()
    ls_watchGlobals(true)
    m.tickTimer.control = "start"
    ls_previewIdle()

    if u_bool(params.returning) and m.started then
        result = u_aa(params.result)
        if u_str(params.from) = "player" and type(result.item) = "roAssociativeArray" then
            m.focusId = u_text(result.item.id)
        end if
        if sourcesMoved then
            ls_reloadKeepingPlace()
        else if storeMoved and live_isSpecial(m.groupId) then
            ' Favorites / Recently watched change while the player runs: rebuild that group.
            ls_reopenGroup()
        else
            if storeMoved then ls_refreshMarks()
            ls_focusChannelById(m.focusId)
            ls_askGuideSoon()
        end if
        ls_updateColumnCounts()
        ls_updateHints()
        return
    end if

    m.started = true
    m.sources = st_sources()
    remembered = invalid
    if st_getSetting("rememberLastChannel") <> false then remembered = st_getSetting("liveLast")
    last = live_lastPlace(remembered)
    m.savedPlace = FormatJson(last)
    requested = u_text(params.sourceId)
    channelId = ""
    ref = mdl_parseRef(params.channelRef)
    if ref <> invalid then
        requested = ref.sourceId
        channelId = ref.id
    end if
    ' Start screen "Last channel": open Recently watched on the newest entry and play it.
    if u_bool(params.playLast) then
        h = st_history()
        if h.Count() > 0 then
            hRef = mdl_parseRef(h[0].r)
            if hRef <> invalid then
                requested = hRef.sourceId
                channelId = hRef.id
                params = u_merge(params, { groupId: live_recentId() })
                m.playOnBuild = hRef.id
            end if
        end if
    end if
    sourceId = live_pickSource(m.sources, requested, last.s)
    if sourceId = "" then
        ls_showNoSources()
        return
    end if
    if requested <> "" and sourceId = requested then
        m.wantGroup = u_text(params.groupId)
        m.focusId = channelId
    else if sourceId = last.s then
        m.wantGroup = last.g
        m.focusId = last.c
    end if
    m.focusChannels = m.focusId <> ""
    ls_loadSource(sourceId)
end sub

sub onHide()
    m.shown = false
    ls_stopPreview()
    ls_watchGlobals(false)
    ' Saved before the stamps are taken, so this write doesn't count as a change on return.
    ls_savePlace()
    m.seenSources = u_num(m.global.sourcesChanged)
    m.seenStore = ls_storeStamp()
    for each t in [m.groupTimer, m.guideTimer, m.tickTimer, m.reloadTimer, m.deferTimer]
        t.control = "stop"
    end for
    ' A covered screen keeps its catalog answers coming (they are cheap cached reads) but the
    ' guide batch is dropped: it is asked again on return.
    ls_cancel("guide")
end sub

sub ls_watchGlobals(on as boolean)
    g = m.global
    if on then
        g.observeFieldScoped("syncProgress", "ls_onSyncProgress")
        g.observeFieldScoped("sourcesChanged", "ls_onSourcesChanged")
        g.observeFieldScoped("storeChanged", "ls_onStoreChanged")
    else
        g.unobserveFieldScoped("syncProgress")
        g.unobserveFieldScoped("sourcesChanged")
        g.unobserveFieldScoped("storeChanged")
    end if
end sub

function ls_storeStamp() as string
    v = m.global.storeChanged
    if type(v) <> "roAssociativeArray" then return ""
    return u_str(v.stamp)
end function

' Remembers the source, group and focused channel for the next visit ({} params = last place).
sub ls_savePlace()
    if m.sourceId = "" then return
    place = { s: m.sourceId, g: m.groupId, c: ls_focusedChannelId() }
    text = FormatJson(place)
    if text = m.savedPlace then return
    m.savedPlace = text
    st_setSetting("liveLast", place)
end sub

sub ls_cancel(name as string)
    id = m.reqs[name]
    if id <> "" then
        if name = "guide" then
            epg_cancel(id)
        else
            cat_cancel(id)
        end if
    end if
    m.reqs[name] = ""
end sub

' ---- sources -----------------------------------------------------------------------------------

sub ls_showNoSources()
    m.sourceId = ""
    m.sourceButton.visible = false
    m.groupsList.content = CreateObject("roSGNode", "ContentNode")
    m.groupsSpinner.active = false
    m.channelsList.content = CreateObject("roSGNode", "ContentNode")
    m.details.visible = false
    ls_showState("noSources")
    m.listEmpty.setFocus(true)
    ls_updateHints()
end sub

sub ls_loadSource(sourceId as string)
    ' A refresh in progress keeps running: its answer only reports how it went.
    for each name in ["groups", "items", "page", "guide"]
        ls_cancel(name)
    end for
    if m.sourceId <> sourceId then ls_stopPreview()
    m.sourceId = sourceId
    m.nowCache = {}
    m.sources = st_sources()
    ls_updateSourceButton()
    m.groupsSpinner.text = live_t("live.loadingGroups")
    m.groupsSpinner.active = true
    ls_showState("loading")
    m.reqs.groups = cat_send("groups", { sourceId: sourceId, kind: "live" }, m.top, "onGroups")
end sub

sub ls_updateSourceButton()
    name = ""
    s = st_source(m.sourceId)
    if s <> invalid then name = u_str(s.name)
    m.sourceButton.text = name
    m.sourceButton.visible = m.sources.Count() > 1
    titleW = m.titleLabel.boundingRect().width
    m.sourceButton.translation = [208 + titleW + 32, 56]
end sub

sub ls_onSourceButton()
    items = []
    for each s in m.sources
        label = u_str(s.name)
        if s.id = m.sourceId then label = live_f("player.current", { label: label })
        items.Push({ id: s.id, label: label })
    end for
    ls_menu(live_t("live.sourcePick"), items, { target: "sources" })
end sub

' The catalog changed (a sync finished) or a source was added or deleted: reload, keeping place.
sub ls_onSourcesChanged()
    m.reloadTimer.control = "stop"
    m.reloadTimer.control = "start"
end sub

sub ls_reload()
    if not m.shown then return
    ls_reloadKeepingPlace()
end sub

sub ls_reloadKeepingPlace()
    m.sources = st_sources()
    if m.sources.Count() = 0 then
        ls_stopPreview()
        ls_showNoSources()
        return
    end if
    if m.groupId <> "" then m.wantGroup = m.groupId
    if m.focusId = "" then m.focusId = ls_focusedChannelId()
    sourceId = live_pickSource(m.sources, m.sourceId, "")
    if sourceId <> m.sourceId then
        m.wantGroup = ""
        m.focusId = ""
    end if
    ls_loadSource(sourceId)
end sub

' ---- groups ------------------------------------------------------------------------------------

sub onGroups(res as object)
    if res.reqId <> m.reqs.groups then return
    m.reqs.groups = ""
    m.groupsSpinner.active = false
    if not res.ok then
        m.allGroups = []
        ls_buildColumn([])
        ls_showError(str_errorOf(res.error))
        return
    end if
    m.allGroups = u_arr(res.data)
    groups = par_filterGroups(m.allGroups, m.sourceId, "live")
    ls_buildColumn(groups)

    col = live_columnIndex(m.column, m.wantGroup)
    if col < 0 then col = ls_firstRealGroup()
    m.wantGroup = ""
    m.groupsList.jumpToItem = col
    if m.top.hasFocus() or m.listEmpty.isInFocusChain() then m.groupsList.setFocus(true)
    ls_openGroup(col)
end sub

' The first real group's column index, or Favorites when the source has none.
function ls_firstRealGroup() as integer
    if m.column.Count() > 2 then return 2
    return 0
end function

sub ls_buildColumn(groups as object)
    fav = live_sourceEntries(st_list("favorites"), m.sourceId, "live").Count()
    recent = live_sourceEntries(st_history(), m.sourceId, "live").Count()
    m.column = live_groupColumn(groups, fav, recent)
    content = CreateObject("roSGNode", "ContentNode")
    parEnabled = par_isEnabled()
    for each entry in m.column
        node = content.createChild("ContentNode")
        countText = ""
        if entry.count >= 0 then countText = entry.count.ToStr()
        node.setFields({ title: entry.name, description: countText })
        iconName = ""
        if entry.id = live_favId() then iconName = "star"
        if entry.id = live_recentId() then iconName = "play"
        locked = false
        if parEnabled and not entry.special then locked = par_isLocked("", entry.name)
        node.addFields({ icon: iconName, current: entry.id = m.groupId, locked: locked })
    end for
    m.groupsList.content = content
end sub

' Favorites and Recently watched counts after the lists changed.
sub ls_updateColumnCounts()
    content = m.groupsList.content
    if content = invalid or m.column.Count() < 2 then return
    fav = live_sourceEntries(st_list("favorites"), m.sourceId, "live").Count()
    recent = live_sourceEntries(st_history(), m.sourceId, "live").Count()
    m.column[0].count = fav
    m.column[1].count = recent
    n0 = content.getChild(0)
    n1 = content.getChild(1)
    if n0 <> invalid then n0.description = fav.ToStr()
    if n1 <> invalid then n1.description = recent.ToStr()
end sub

sub ls_markCurrentGroup()
    content = m.groupsList.content
    if content = invalid then return
    for i = 0 to content.getChildCount() - 1
        node = content.getChild(i)
        on = i < m.column.Count() and m.column[i].id = m.groupId
        if node.current <> on then node.current = on
    end for
end sub

sub ls_onGroupFocused()
    ls_updateHints()
    m.groupTimer.control = "stop"
    m.groupTimer.control = "start"
end sub

sub ls_onGroupTimer()
    i = m.groupsList.itemFocused
    if i < 0 or i >= m.column.Count() then return
    if m.column[i].id = m.groupId then return
    ls_openGroup(i)
end sub

' OK on a group: open it (now, not after the pause) and move to its channels.
sub ls_onGroupSelected()
    i = m.groupsList.itemSelected
    if i < 0 or i >= m.column.Count() then return
    m.groupTimer.control = "stop"
    if m.column[i].id <> m.groupId then ls_openGroup(i)
    ls_enterChannels()
end sub

' Focus moves to the channel list once it has rows (now, or when they arrive).
sub ls_enterChannels()
    if m.items.Count() > 0 and m.built > 0 then
        m.channelsList.setFocus(true)
    else if m.listEmpty.visible and m.listEmpty.actionLabel <> "" then
        m.listEmpty.setFocus(true)
    else if m.listState = "loading" then
        m.focusChannels = true
    end if
end sub

sub ls_openGroup(col as integer)
    if col < 0 or col >= m.column.Count() then return
    for each name in ["items", "page", "guide"]
        ls_cancel(name)
    end for
    ls_stopBuild()
    entry = m.column[col]
    m.groupId = entry.id
    m.groupName = entry.name
    m.groupIndex = entry.index
    ls_markCurrentGroup()
    ls_clearItems()

    if not entry.special and par_needsPin("", entry.name) then
        ' Nothing to move into until it is unlocked: a pending "focus the channels" goes.
        m.focusChannels = false
        ls_showState("locked")
        return
    end if
    m.listSpinner.text = live_t("live.loadingChannels")
    ls_showState("loading")
    ls_requestList(entry)
end sub

' Opens the current group again (after a lock, a hide, or a favorites change), keeping focus.
sub ls_reopenGroup()
    if m.focusId = "" then m.focusId = ls_focusedChannelId()
    col = live_columnIndex(m.column, m.groupId)
    if col < 0 then col = ls_firstRealGroup()
    m.groupId = ""
    ls_openGroup(col)
end sub

' Asks the Catalog worker for the group's list (its first page, and where the channel to land on
' sits). Favorites and Recently watched send their saved refs; the worker resolves them.
sub ls_requestList(entry as object)
    target = m.focusId
    if target = "" then target = m.playOnBuild
    args = { sourceId: m.sourceId, open: true, quality: st_getSetting("qualityFilter"), from: 0, count: live_firstPage(), findId: target }
    if entry.special then
        if entry.id = live_favId() then
            entries = live_sourceEntries(st_list("favorites"), m.sourceId, "live")
        else
            entries = live_sourceEntries(st_history(), m.sourceId, "live")
        end if
        if entries.Count() = 0 then
            ls_setItems([], 0)
            return
        end if
        m.listSpinner.text = live_t("live.findingChannels")
        args.groupIndex = -1
        args.refs = live_entryRefs(entries)
    else
        args.groupIndex = entry.index
        args.groupName = entry.name
    end if
    m.reqs.items = cat_send("liveList", args, m.top, "onItems")
end sub

sub onItems(res as object)
    if res.reqId <> m.reqs.items then return
    m.reqs.items = ""
    if not res.ok or type(res.data) <> "roAssociativeArray" then
        ls_showError(str_errorOf(res.error))
        return
    end if
    data = res.data
    m.listKey = u_str(data.key)
    m.wantAt = u_num(data.at)
    ls_setItems(u_arr(data.items), u_num(data.total))
    ls_loadMore()
end sub

' The next page when the list needs one (live_needsPage).
sub ls_loadMore()
    if m.reqs.page <> "" or m.reqs.items <> "" or m.listKey = "" then return
    loaded = m.items.Count()
    if not live_needsPage(loaded, m.total, m.channelsList.itemFocused, m.wantAt) then return
    m.reqs.page = cat_send("liveList", { sourceId: m.sourceId, key: m.listKey, from: loaded, count: live_pageSize() }, m.top, "onPage")
end sub

sub onPage(res as object)
    if res.reqId <> m.reqs.page then return
    m.reqs.page = ""
    if not res.ok or type(res.data) <> "roAssociativeArray" then
        ' The worker no longer keeps this list (another list replaced it): open it again in place.
        if u_str(u_aa(res.error).code) = "stale" then ls_reopenGroup()
        return
    end if
    data = res.data
    if u_num(data.from) <> m.items.Count() then return
    m.total = u_num(data.total)
    ls_appendItems(u_arr(data.items))
    ls_loadMore()
end sub

' ---- Favorites and Recently watched --------------------------------------------------------------

' The name of the group an item belongs to (Favorites / Recently watched channels carry theirs).
function ls_groupNameOf(item as object) as string
    if not live_isSpecial(m.groupId) then return m.groupName
    own = item.groupName
    if u_isString(own) then return own
    gi = u_num(item.groupIndex)
    if item.groupIndex <> invalid and gi >= 0 and gi < m.allGroups.Count() then return u_text(m.allGroups[gi].name)
    return ""
end function

' The group file index of an item, for history hints; -1 when unknown.
function ls_groupIndexOf(item as object) as integer
    if not live_isSpecial(m.groupId) then return m.groupIndex
    if item.groupIndex = invalid then return -1
    return u_num(item.groupIndex)
end function

' ---- the channel list --------------------------------------------------------------------------

' Empties the list while a group loads; focus stays where it is (the list shows again, focused,
' when the rows arrive).
sub ls_clearItems()
    ls_stopBuild()
    m.items = []
    m.total = 0
    m.listKey = ""
    m.wantAt = -1
    m.indexById = {}
    m.built = 0
    m.channelsList.content = CreateObject("roSGNode", "ContentNode")
    ls_showDetails(-1)
end sub

' Shows the first page of a list (`total` channels in all): its rows now, later pages through
' ls_appendItems.
sub ls_setItems(items as object, total as integer)
    ls_stopBuild()
    m.items = []
    m.indexById = {}
    m.total = total
    root = CreateObject("roSGNode", "ContentNode")
    m.build = { root: root, favs: ls_favSet(), locks: par_lockSnapshot(), nowSec: u_nowSec() }
    m.built = 0
    m.channelsList.content = root
    ls_addRows(items)
    ls_afterBuild(true)
end sub

' Another page of the open list: its rows go at the end.
sub ls_appendItems(items as object)
    if m.build = invalid or items.Count() = 0 then return
    ls_addRows(items)
    ls_afterBuild(false)
end sub

sub ls_addRows(items as object)
    for each item in items
        m.indexById[u_text(item.id)] = m.items.Count()
        m.items.Push(item)
    end for
    ls_buildRows(items.Count())
end sub

function ls_favSet() as object
    favs = {}
    favs.SetModeCaseSensitive()
    for each e in live_sourceEntries(st_list("favorites"), m.sourceId, "live")
        favs[e.r] = true
    end for
    return favs
end function

sub ls_buildRows(n as integer)
    b = m.build
    last = m.built + n - 1
    if last >= m.items.Count() then last = m.items.Count() - 1
    for i = m.built to last
        item = m.items[i]
        ref = mdl_ref(m.sourceId, "live", u_text(item.id))
        locked = par_lockedIn(b.locks, ref, ls_groupNameOf(item))
        flags = { fav: b.favs.DoesExist(ref), locked: locked, playing: ref = m.preview.ref }
        f = live_rowFields(item, flags, live_cachedNow(m.nowCache.Lookup(u_text(item.id)), b.nowSec), b.nowSec)
        node = b.root.createChild("ContentNode")
        node.setFields({ title: f.title, HDPosterUrl: f.HDPosterUrl, description: f.description })
        node.addFields({ num: f.num, nowProgress: f.nowProgress, quality: f.quality, archive: f.archive, fav: f.fav, locked: f.locked, playing: f.playing })
    end for
    m.built = last + 1
end sub

sub ls_stopBuild()
    m.build = invalid
end sub

' After rows were added (fresh: a new list): the empty state, the pending focus, details and
' guide data.
sub ls_afterBuild(fresh as boolean)
    if m.items.Count() = 0 then
        ' Nothing to move into: a pending "focus the channels" goes, and focus left in the list or
        ' on a button that just went (Unlock, Try again) goes to the button now shown, else back
        ' to the groups.
        m.focusChannels = false
        ls_showState(ls_emptyStateFor(m.groupId))
        if m.channelsList.hasFocus() or m.listEmpty.isInFocusChain() then
            if m.listEmpty.actionLabel <> "" then
                m.listEmpty.setFocus(true)
            else
                m.groupsList.setFocus(true)
            end if
        end if
        ls_showDetails(-1)
        ls_updateHints()
        return
    end if
    ls_showState("")
    ' The channel to land on (coming back, last place, after a hide); a fresh list starts at its
    ' top. A target further down (the worker said where: m.wantAt) waits for its page.
    pending = m.wantAt >= m.items.Count() and m.items.Count() < m.total
    if m.focusId <> "" then
        idx = m.indexById.Lookup(m.focusId)
        if type(idx) = "roInt" or type(idx) = "Integer" or type(idx) = "roInteger" then
            m.channelsList.jumpToItem = idx
            m.focusId = ""
            m.wantAt = -1
        else
            if fresh then m.channelsList.jumpToItem = 0
            if not pending then
                m.focusId = ""
                m.wantAt = -1
            end if
        end if
    else if fresh then
        m.channelsList.jumpToItem = 0
    end if
    if m.focusChannels then
        m.focusChannels = false
        if m.groupsList.hasFocus() or m.top.hasFocus() or m.listEmpty.isInFocusChain() then m.channelsList.setFocus(true)
    end if
    if m.playOnBuild <> "" then
        target = m.indexById.Lookup(m.playOnBuild)
        if type(target) = "roInt" or type(target) = "Integer" or type(target) = "roInteger" then
            m.playOnBuild = ""
            ls_playFull(target)
            return
        else if not pending then
            m.playOnBuild = ""
        end if
    end if
    ls_showDetails(m.channelsList.itemFocused)
    ls_askGuideSoon()
    ls_updateHints()
end sub

sub ls_focusChannelById(id as string)
    if id = "" then return
    idx = m.indexById.Lookup(id)
    if type(idx) <> "roInt" and type(idx) <> "Integer" and type(idx) <> "roInteger" then return
    m.channelsList.jumpToItem = idx
    m.focusId = ""
    ls_showDetails(idx)
end sub

function ls_focusedChannelId() as string
    i = m.channelsList.itemFocused
    if i < 0 or i >= m.items.Count() then return ""
    return u_text(m.items[i].id)
end function

sub ls_onChannelFocused()
    ls_showDetails(m.channelsList.itemFocused)
    ls_updateHints()
    ls_askGuideSoon()
    ls_loadMore()
end sub

' Favorite and lock marks after a Store write: the Store is read once (favorites set and a lock
' snapshot), and only rows whose marks changed are touched.
sub ls_refreshMarks()
    root = m.channelsList.content
    if root = invalid then return
    favs = ls_favSet()
    locks = par_lockSnapshot()
    if m.build <> invalid then
        m.build.favs = favs
        m.build.locks = locks
    end if
    for i = 0 to m.built - 1
        node = root.getChild(i)
        if node = invalid then exit for
        item = m.items[i]
        ref = mdl_ref(m.sourceId, "live", u_text(item.id))
        fav = favs.DoesExist(ref)
        if node.fav <> fav then node.fav = fav
        locked = par_lockedIn(locks, ref, ls_groupNameOf(item))
        if node.locked <> locked then node.locked = locked
    end for
    ls_updateColumnCounts()
    ls_showDetails(m.channelsList.itemFocused)
end sub

sub ls_onStoreChanged()
    if not m.shown then return
    v = m.global.storeChanged
    section = ""
    if type(v) = "roAssociativeArray" then section = u_str(v.section)
    if section = "favorites" and m.groupId = live_favId() then
        ls_reopenGroup()
        ls_updateColumnCounts()
    else if section = "history" and m.groupId = live_recentId() then
        ls_reopenGroup()
        ls_updateColumnCounts()
    else if section = "favorites" or section = "locks" then
        ls_refreshMarks()
    else if section = "history" then
        ' A play elsewhere changes no mark here, only the Recently watched count.
        ls_updateColumnCounts()
    else if section = "settings" then
        m.use24h = u_str(st_getSetting("timeFormat")) = "24h"
    end if
end sub

' ---- list states (loading, empty, error, locked) ------------------------------------------------

' kind: "" (the list), loading, error, locked, noSources, noGroups, emptyGroup, noFavorites,
' noRecent.
sub ls_showState(kind as string)
    m.listState = kind
    m.listSpinner.active = kind = "loading"
    if kind = "" or kind = "loading" then
        m.listEmpty.visible = false
        m.channelsList.visible = kind = ""
        if kind = "loading" then ls_onSyncProgress()
        return
    end if
    m.channelsList.visible = false
    e = m.listEmpty
    e.actionLabel = ""
    if kind = "locked" then
        e.icon = "lock"
        e.title = live_t("live.lockedGroupTitle")
        e.message = live_t("live.lockedGroupBody")
        e.actionLabel = live_t("live.unlock")
    else if kind = "noSources" then
        e.icon = "sources"
        e.title = live_t("live.noSourcesTitle")
        e.message = live_t("live.noSourcesBody")
        e.actionLabel = live_t("live.addSource")
    else if kind = "noGroups" then
        e.icon = "live"
        e.title = live_t("live.noGroupsTitle")
        e.message = live_t("live.noGroupsBody")
        e.actionLabel = live_t("menu.refresh")
    else if kind = "noFavorites" then
        e.icon = "star"
        e.title = live_t("live.noFavoritesTitle")
        e.message = live_t("live.noFavoritesBody")
    else if kind = "noRecent" then
        e.icon = "play"
        e.title = live_t("live.noRecentTitle")
        e.message = live_t("live.noRecentBody")
    else if kind = "emptyGroup" then
        e.icon = "live"
        e.title = live_t("live.emptyGroupTitle")
        e.message = live_t("live.emptyGroupBody")
    else
        e.icon = "alert"
        e.title = live_t("live.loadFailed")
        e.message = m.errorText
        e.actionLabel = str_t("common.retry")
    end if
    e.visible = true
    ls_updateHints()
end sub

function ls_emptyStateFor(groupId as string) as string
    if groupId = live_favId() then return "noFavorites"
    if groupId = live_recentId() then return "noRecent"
    if m.column.Count() <= 2 then return "noGroups"
    return "emptyGroup"
end function

sub ls_showError(text as string)
    m.errorText = text
    m.focusChannels = false
    ls_clearItems()
    ls_showState("error")
    if m.channelsList.hasFocus() or m.top.hasFocus() then m.listEmpty.setFocus(true)
    ls_showDetails(-1)
end sub

' The button of the empty state: Try again, Unlock, Add a source, Refresh.
sub ls_onEmptyAction()
    kind = m.listState
    if kind = "noSources" then
        nav_go("sources")
    else if kind = "locked" then
        ls_askPin(live_f("pin.group", { name: m.groupName }), { action: "openGroup", groupId: m.groupId })
    else if kind = "noGroups" then
        ls_refreshSource()
    else if kind = "error" then
        m.groupsList.setFocus(true)
        m.focusChannels = true
        if m.column.Count() <= 2 and m.allGroups.Count() = 0 then
            ls_reloadKeepingPlace()
        else
            ls_reopenGroup()
        end if
    end if
end sub

' Sync progress in the loading line while this source syncs (a first load syncs first).
sub ls_onSyncProgress()
    if m.listState <> "loading" and not m.groupsSpinner.active then return
    p = m.global.syncProgress
    if type(p) <> "roAssociativeArray" then return
    if u_str(p.sourceId) <> m.sourceId or not u_bool(p.active) then return
    stage = str_t("sync.stage." + u_str(p.stage))
    total = u_num(p.total)
    if total > 0 then
        text = live_f("live.syncing", { stage: stage, done: u_num(p.done), total: total })
    else
        text = live_f("live.syncingNoTotal", { stage: stage })
    end if
    if m.groupsSpinner.active then m.groupsSpinner.text = text
    if m.listState = "loading" then m.listSpinner.text = text
end sub

' ---- details -----------------------------------------------------------------------------------

sub ls_showDetails(index as integer)
    if index < 0 or index >= m.items.Count() then
        m.details.visible = false
        return
    end if
    m.details.visible = true
    item = m.items[index]
    id = u_text(item.id)
    nowSec = u_nowSec()
    m.detLogo.name = u_text(item.name)
    m.detLogo.uri = u_text(item.logo)
    m.detName.text = u_text(item.name)
    parts = []
    if u_num(item.num) > 0 then parts.Push(u_num(item.num).ToStr())
    groupName = ls_groupNameOf(item)
    if groupName <> "" then parts.Push(groupName)
    q = mdl_qualityLabel(u_str(item.quality))
    if q <> "" then parts.Push(q)
    if u_bool(item.archive) then
        if u_num(item.archiveDays) > 0 then
            parts.Push(live_f("live.archiveDays", { days: u_num(item.archiveDays) }))
        else
            parts.Push(live_t("live.archive"))
        end if
    end if
    m.detMeta.text = u_join(parts, "  ·  ")

    entry = m.nowCache.Lookup(id)
    now = live_cachedNow(entry, nowSec)
    nxt = live_cachedNext(entry, nowSec)
    if now <> invalid then
        m.detNow.text = u_text(now.title)
        timeText = live_timeRange(now, m.use24h)
        leftText = live_leftText(now, nowSec)
        if leftText <> "" then timeText = timeText + "  ·  " + leftText
        m.detTime.text = timeText
        m.detBar.progress = live_progressOf(now, nowSec)
        m.detBar.visible = true
        m.detDesc.text = u_text(now.desc)
    else
        m.detNow.text = live_t("live.noGuide")
        m.detTime.text = ""
        m.detBar.visible = false
        m.detDesc.text = ""
    end if
    if nxt <> invalid then
        m.detNext.text = live_f("live.next", { title: live_f("live.nextAt", { time: u_clockText(u_num(nxt.start), m.use24h), title: u_text(nxt.title) }) })
    else
        m.detNext.text = ""
    end if
    m.detHint.text = ls_okHintText(item)
end sub

' What OK does on this channel, for the details line.
function ls_okHintText(item as object) as string
    ref = mdl_ref(m.sourceId, "live", u_text(item.id))
    if par_needsPin(ref, ls_groupNameOf(item)) then return live_t("live.previewLocked")
    action = live_okAction(ls_previewOn(), m.preview.ref, m.preview.state, ref)
    if action = "full" then
        if ls_previewOn() then return live_t("live.previewAgain")
        return live_t("live.previewOff")
    end if
    return live_t("live.previewIdle")
end function

' ---- guide data ---------------------------------------------------------------------------------

sub ls_askGuideSoon()
    m.guideTimer.control = "stop"
    m.guideTimer.control = "start"
end sub

' Asks the guide worker for now/next of the rows around the focused one that need it.
sub ls_askGuide()
    if not m.shown or m.items.Count() = 0 or m.sourceId = "" then return
    nowSec = u_nowSec()
    w = live_window(m.channelsList.itemFocused, m.items.Count(), 4, 12)
    stale = live_staleChannels(m.items, w.first, w.last, m.nowCache, nowSec, 600)
    if stale.Count() = 0 then return
    ls_cancel("guide")
    ' Mark them asked, so a guide without data isn't asked again every scroll.
    for each ch in stale
        m.nowCache[u_text(ch.id)] = { at: nowSec, now: invalid, next: invalid }
    end for
    m.reqs.guide = epg_send("nowNext", { sourceId: m.sourceId, channels: stale }, m.top, "onNowNext")
end sub

sub onNowNext(res as object)
    if res.reqId <> m.reqs.guide then return
    m.reqs.guide = ""
    if not res.ok or type(res.data) <> "roAssociativeArray" then return
    nowSec = u_nowSec()
    root = m.channelsList.content
    for each id in res.data
        v = res.data[id]
        if type(v) = "roAssociativeArray" then
            entry = { at: nowSec, now: v.Lookup("now"), next: v.Lookup("next") }
            if type(entry.now) <> "roAssociativeArray" then entry.now = invalid
            if type(entry.next) <> "roAssociativeArray" then entry.next = invalid
            m.nowCache[id] = entry
            idx = m.indexById.Lookup(id)
            if idx <> invalid and root <> invalid then
                node = root.getChild(idx)
                if node <> invalid then ls_paintNow(node, entry, nowSec)
            end if
        end if
    end for
    ls_showDetails(m.channelsList.itemFocused)
end sub

sub ls_paintNow(node as object, entry as dynamic, nowSec as integer)
    now = live_cachedNow(entry, nowSec)
    if now = invalid then
        node.description = ""
        node.nowProgress = 0.0
    else
        node.description = u_text(now.title)
        node.nowProgress = live_progressOf(now, nowSec)
    end if
end sub

' Every 30 s: progress bars move, finished programmes roll over, and the guide is asked again
' for rows whose programme ended.
sub ls_onTick()
    if not m.shown or m.items.Count() = 0 then return
    nowSec = u_nowSec()
    root = m.channelsList.content
    w = live_window(m.channelsList.itemFocused, m.items.Count(), 8, 12)
    for i = w.first to w.last
        if i < m.built and root <> invalid then
            node = root.getChild(i)
            entry = m.nowCache.Lookup(u_text(m.items[i].id))
            if node <> invalid and entry <> invalid then ls_paintNow(node, entry, nowSec)
        end if
    end for
    ls_showDetails(m.channelsList.itemFocused)
    ls_askGuide()
end sub

' ---- OK, preview and full screen ----------------------------------------------------------------

function ls_noPreview() as object
    return { ref: "", index: -1, item: invalid, state: "none", retried: false, format: "" }
end function

function ls_previewOn() as boolean
    v = st_getSetting("preview")
    if type(v) = "roBoolean" or type(v) = "Boolean" then return v
    return true
end function

sub ls_onChannelSelected()
    i = m.channelsList.itemSelected
    if i < 0 or i >= m.items.Count() then return
    ls_channelAction("ok", i)
end sub

' OK (action "ok") or Play (action "play") on a channel, behind the parental PIN in Ask mode.
sub ls_channelAction(action as string, index as integer)
    item = m.items[index]
    ref = mdl_ref(m.sourceId, "live", u_text(item.id))
    if par_needsPin(ref, ls_groupNameOf(item)) then
        ls_askPin(live_f("pin.channel", { name: u_text(item.name) }), { action: action, index: index, id: u_text(item.id) })
        return
    end if
    ls_runChannelAction(action, index)
end sub

sub ls_runChannelAction(action as string, index as integer)
    item = m.items[index]
    ref = mdl_ref(m.sourceId, "live", u_text(item.id))
    if action = "play" or live_okAction(ls_previewOn(), m.preview.ref, m.preview.state, ref) = "full" then
        ls_playFull(index)
    else
        ls_startPreview(index)
    end if
end sub

sub ls_startPreview(index as integer)
    ls_stopPreview()
    item = m.items[index]
    ref = mdl_ref(m.sourceId, "live", u_text(item.id))
    m.preview = { ref: ref, index: index, item: item, state: "loading", retried: false, format: "" }
    ls_setPlayingMark(index, true)
    m.previewName.text = u_text(item.name)
    m.previewMsg.text = ""
    m.previewSpinner.active = true
    m.reqs.preview = cat_send("streamUrl", { sourceId: m.sourceId, kind: "live", item: item }, m.top, "onPreviewUrl")
    ls_showDetails(m.channelsList.itemFocused)
    ls_updateHints()
end sub

sub onPreviewUrl(res as object)
    if res.reqId <> m.reqs.preview then return
    m.reqs.preview = ""
    if not res.ok or type(res.data) <> "roAssociativeArray" then
        ls_previewFailed(str_errorOf(res.error))
        return
    end if
    data = res.data
    format = live_formatOf(data)
    if format = "" then
        ls_previewFailed(live_streamErrorText("unsupported"))
        return
    end if
    m.preview.format = format
    content = CreateObject("roSGNode", "ContentNode")
    content.url = u_str(data.url)
    content.streamFormat = format
    content.live = true
    content.title = u_text(m.preview.item.name)
    headers = live_httpHeaders(data.headers)
    if headers.Count() > 0 then content.HttpHeaders = headers
    m.video.content = content
    m.video.visible = true
    m.video.control = "play"
end sub

sub ls_onPreviewState()
    state = m.video.state
    if m.preview.ref = "" then return
    if state = "playing" then
        m.preview.state = "playing"
        m.previewSpinner.active = false
        m.previewMsg.text = ""
        m.previewStrip.visible = true
        m.previewName.visible = true
    else if state = "buffering" then
        m.preview.state = "buffering"
        m.previewSpinner.active = true
    else if state = "error" then
        code = live_streamError(m.video.errorCode, u_str(m.video.errorMsg) + " " + u_str(m.video.errorStr), m.preview.format)
        print "LiveScreen: preview error "; m.video.errorCode; " ("; code; ")"
        if not m.preview.retried and code <> "tsFormat" and code <> "unsupported" then
            ' One retry with a fresh stream address (they can expire), then the message.
            m.preview.retried = true
            m.video.control = "stop"
            m.video.content = invalid
            m.reqs.preview = cat_send("streamUrl", { sourceId: m.sourceId, kind: "live", item: m.preview.item }, m.top, "onPreviewUrl")
            return
        end if
        ls_previewFailed(live_streamErrorText(code))
    else if state = "finished" then
        ls_stopPreview()
    end if
    ls_showDetails(m.channelsList.itemFocused)
    ls_updateHints()
end sub

sub ls_previewFailed(text as string)
    m.video.control = "stop"
    m.video.content = invalid
    m.video.visible = false
    m.preview.state = "error"
    m.previewSpinner.active = false
    m.previewStrip.visible = false
    m.previewName.visible = false
    m.previewMsg.text = text
    ls_showDetails(m.channelsList.itemFocused)
end sub

' Stops the preview and releases the decoder (before full screen, on hide, on a source switch).
sub ls_stopPreview()
    ls_cancel("preview")
    if m.preview.ref <> "" then
        m.video.control = "stop"
        m.video.content = invalid
        ls_setPlayingMark(m.preview.index, false)
    end if
    m.preview = ls_noPreview()
    ls_previewIdle()
end sub

sub ls_previewIdle()
    m.video.visible = false
    m.previewSpinner.active = false
    m.previewStrip.visible = false
    m.previewName.visible = false
    if ls_previewOn() then
        m.previewMsg.text = live_t("live.previewIdle")
    else
        m.previewMsg.text = live_t("live.previewOff")
    end if
end sub

sub ls_setPlayingMark(index as integer, on as boolean)
    root = m.channelsList.content
    if root = invalid or index < 0 or index >= m.built then return
    node = root.getChild(index)
    if node <> invalid then node.playing = on
end sub

' Full screen: the preview stops first, then the player gets the group's channels for zapping
' (at most live_playCap() around this one; callFunc copies them).
sub ls_playFull(index as integer)
    ls_stopPreview()
    item = m.items[index]
    m.focusId = u_text(item.id)
    ls_savePlace()
    w = live_playWindow(m.items.Count(), index, live_playCap())
    list = m.items
    if w.first > 0 or w.last < m.items.Count() - 1 then
        list = []
        for i = w.first to w.last
            list.Push(m.items[i])
        end for
    end if
    nav_play({
        mode: "live",
        sourceId: m.sourceId,
        item: item,
        list: list,
        index: index - w.first,
        title: u_text(item.name),
        subtitle: ls_groupNameOf(item),
        groupName: ls_groupNameOf(item),
        groupIndex: ls_groupIndexOf(item)
    })
end sub

' ---- options menus ------------------------------------------------------------------------------

sub ls_menu(title as string, items as object, context as object)
    if items.Count() = 0 then return
    menu = CreateObject("roSGNode", "ContextMenu")
    menu.title = title
    menu.items = items
    menu.context = context
    menu.observeField("chosen", "ls_onMenuChosen")
    nav_showDialog(menu)
end sub

sub ls_channelMenu(index as integer)
    if index < 0 or index >= m.items.Count() then return
    item = m.items[index]
    ref = mdl_ref(m.sourceId, "live", u_text(item.id))
    items = [{ id: "watch", label: live_t("menu.watch") }]
    if st_isFavorite(ref) then
        items.Push({ id: "fav", label: live_t("menu.removeFavorite") })
    else
        items.Push({ id: "fav", label: live_t("menu.addFavorite") })
    end if
    items.Push({ id: "hide", label: live_t("menu.hideChannel") })
    if par_isEnabled() then
        if st_isLocked(ref) then
            items.Push({ id: "unlock", label: live_t("menu.unlockChannel") })
        else
            items.Push({ id: "lock", label: live_t("menu.lockChannel") })
        end if
    end if
    if m.groupId = live_recentId() then items.Push({ id: "clearRecent", label: live_t("menu.clearRecent") })
    items.Push({ id: "refresh", label: live_t("menu.refresh") })
    ls_menu(u_text(item.name), items, { target: "channel", index: index, id: u_text(item.id) })
end sub

sub ls_groupMenu(col as integer)
    if col < 0 or col >= m.column.Count() then return
    entry = m.column[col]
    items = []
    if not entry.special then
        items.Push({ id: "hideGroup", label: live_t("menu.hideGroup") })
        if par_isEnabled() then
            key = par_groupKey(m.sourceId, "live", entry.name)
            if st_isLocked(key) then
                items.Push({ id: "unlockGroup", label: live_t("menu.unlockGroup") })
            else
                items.Push({ id: "lockGroup", label: live_t("menu.lockGroup") })
            end if
        end if
    else if entry.id = live_recentId() and entry.count > 0 then
        items.Push({ id: "clearRecent", label: live_t("menu.clearRecent") })
    end if
    items.Push({ id: "refresh", label: live_t("menu.refresh") })
    ls_menu(entry.name, items, { target: "group", col: col, groupId: entry.id })
end sub

sub ls_onMenuChosen(event as object)
    chosen = event.getData()
    if chosen = "" then return
    ls_handleMenu(chosen, u_aa(event.getRoSGNode().context))
end sub

sub ls_handleMenu(chosen as string, ctx as object)
    target = u_str(ctx.target)
    if target = "sources" then
        if chosen <> m.sourceId then
            m.wantGroup = ""
            m.focusId = ""
            m.groupId = ""
            m.groupsList.setFocus(true)
            ls_loadSource(chosen)
        end if
        return
    end if
    if chosen = "refresh" then
        ls_refreshSource()
        return
    end if
    if chosen = "clearRecent" then
        st_listClear("history")
        return
    end if
    if target = "channel" then
        index = ls_indexOfCtx(ctx)
        if index < 0 then return
        item = m.items[index]
        name = u_text(item.name)
        ref = mdl_ref(m.sourceId, "live", u_text(item.id))
        if chosen = "watch" then
            ls_channelAction("play", index)
        else if chosen = "fav" then
            ls_toggleFavorite(item, ref)
        else if chosen = "hide" then
            ls_hideChannel(index, ref, name)
        else if chosen = "lock" then
            if st_setLocked(ref, name, true) then
                nav_toast(live_f("toast.locked", { name: name }), "success")
            else
                ls_lockRefused()
            end if
        else if chosen = "unlock" then
            ls_unlock({ action: "unlockChannel", key: ref, name: name })
        end if
    else if target = "group" then
        col = live_columnIndex(m.column, u_str(ctx.groupId))
        if col < 0 then return
        entry = m.column[col]
        key = par_groupKey(m.sourceId, "live", entry.name)
        if chosen = "hideGroup" then
            ls_hideGroup(col, key, entry.name)
        else if chosen = "lockGroup" then
            if st_setLocked(key, entry.name, true) then
                nav_toast(live_f("toast.locked", { name: entry.name }), "success")
                ls_reloadKeepingPlace()
            else
                ls_lockRefused()
            end if
        else if chosen = "unlockGroup" then
            ls_unlock({ action: "unlockGroup", key: key, name: entry.name })
        end if
    end if
end sub

' The channel a menu was opened on, found again by id (the list may have changed under it).
function ls_indexOfCtx(ctx as object) as integer
    id = u_text(ctx.id)
    idx = m.indexById.Lookup(id)
    if idx = invalid then return -1
    return idx
end function

sub ls_toggleFavorite(item as object, ref as string)
    name = u_text(item.name)
    if st_listRemove("favorites", ref) then
        nav_toast(live_f("toast.favRemoved", { name: name }), "info")
        return
    end if
    ' Saved with the group it came from (g), so Favorites finds the channel in one read.
    entry = { r: ref, n: name }
    gi = ls_groupIndexOf(item)
    if gi >= 0 then entry.g = gi
    st_listPut("favorites", entry)
    nav_toast(live_f("toast.favAdded", { name: name }), "success")
end sub

sub ls_hideChannel(index as integer, ref as string, name as string)
    if m.preview.ref = ref then ls_stopPreview()
    st_setHidden(ref, name, true)
    nav_toast(live_f("toast.hidden", { name: name }), "info")
    ' Gone at once: its row goes here and from the worker's copy (later pages line up), and the
    ' next open leaves it out through par_filterItems.
    root = m.channelsList.content
    id = u_text(m.items[index].id)
    if index < m.built and root <> invalid then root.removeChildIndex(index)
    m.items.Delete(index)
    m.built = m.built - 1
    m.total = m.total - 1
    m.indexById = {}
    for i = 0 to m.items.Count() - 1
        m.indexById[u_text(m.items[i].id)] = i
    end for
    if m.listKey <> "" then cat_post("liveList", { sourceId: m.sourceId, key: m.listKey, drop: id })
    if m.preview.index > index then m.preview.index = m.preview.index - 1
    if m.items.Count() = 0 then
        ls_afterBuild(true)
    else
        ls_showDetails(m.channelsList.itemFocused)
        ls_updateHints()
    end if
end sub

sub ls_hideGroup(col as integer, key as string, name as string)
    st_setHidden(key, name, true)
    nav_toast(live_f("toast.hidden", { name: name }), "info")
    ' Gone at once: the column drops it and the next group opens.
    groups = []
    for i = 2 to m.column.Count() - 1
        if i <> col then
            e = m.column[i]
            groups.Push({ id: e.id, name: e.name, count: e.count, index: e.index })
        end if
    end for
    if m.column[col].id = m.groupId then m.groupId = ""
    ls_buildColumn(groups)
    target = col
    if target >= m.column.Count() then target = m.column.Count() - 1
    m.groupsList.jumpToItem = target
    m.groupsList.setFocus(true)
    if m.groupId = "" then ls_openGroup(target)
end sub

' A lock the Store refused: 100 locks already, or storage full.
sub ls_lockRefused()
    if st_isFull() then
        nav_toast(live_t("toast.storageFull"), "error")
    else
        nav_toast(live_t("toast.lockFull"), "error")
    end if
end sub

' Unlocking needs the PIN unless this session is unlocked.
sub ls_unlock(action as object)
    if par_isUnlocked() then
        ls_runPinAction(action)
    else
        ls_askPin(live_t("pin.title"), action)
    end if
end sub

sub ls_refreshSource()
    if m.sourceId = "" or m.reqs.sync <> "" then return
    s = st_source(m.sourceId)
    name = ""
    if s <> invalid then name = u_str(s.name)
    nav_toast(live_f("toast.refreshing", { name: name }), "info")
    m.syncName = name
    m.reqs.sync = cat_send("sync", { sourceId: m.sourceId, force: true }, m.top, "onSyncDone")
end sub

' The catalog was rewritten: sourcesChanged reloads the lists; this only reports the outcome.
sub onSyncDone(res as object)
    if res.reqId <> m.reqs.sync then return
    m.reqs.sync = ""
    name = u_str(m.syncName)
    if res.ok then
        nav_toast(str_f("sync.done", { name: name }), "success")
    else
        nav_toast(str_f("sync.failed", { name: name }) + " " + str_errorOf(res.error), "error")
    end if
end sub

' ---- PIN ---------------------------------------------------------------------------------------

sub ls_askPin(message as string, action as object)
    if not par_isEnabled() then
        ls_runPinAction(action)
        return
    end if
    dlg = CreateObject("roSGNode", "PinDialog")
    dlg.title = live_t("pin.title")
    dlg.message = [message]
    dlg.context = action
    dlg.observeField("submitted", "ls_onPinSubmitted")
    nav_showDialog(dlg)
end sub

sub ls_onPinSubmitted(event as object)
    pin = event.getData()
    action = u_aa(event.getRoSGNode().context)
    if par_checkPin(pin) then
        ls_defer({ kind: "pin", action: action })
    else
        nav_toast(live_t("toast.wrongPin"), "error")
    end if
end sub

sub ls_runPinAction(action as object)
    a = u_str(action.action)
    if a = "ok" or a = "play" then
        idx = m.indexById.Lookup(u_text(action.id))
        if idx <> invalid then ls_runChannelAction(a, idx)
    else if a = "openGroup" then
        col = live_columnIndex(m.column, u_str(action.groupId))
        if col >= 0 then
            m.groupId = ""
            ls_openGroup(col)
            m.focusChannels = true
        end if
    else if a = "unlockChannel" or a = "unlockGroup" then
        st_setLocked(u_str(action.key), u_str(action.name), false)
        nav_toast(live_f("toast.unlocked", { name: u_str(action.name) }), "success")
        if a = "unlockGroup" then ls_reloadKeepingPlace()
    end if
end sub

' ---- focus and keys ------------------------------------------------------------------------------

' Focus that lands on the screen root goes to its default child.
sub ls_onFocusChange()
    if m.top.hasFocus() then
        if m.listState = "noSources" then
            m.listEmpty.setFocus(true)
        else if m.column.Count() > 0 then
            m.groupsList.setFocus(true)
        end if
    end if
    ls_updateHints()
end sub

function ls_area() as string
    if m.channelsList.hasFocus() then return "channels"
    if m.groupsList.hasFocus() then return "groups"
    if m.sourceButton.hasFocus() then return "source"
    if m.listEmpty.isInFocusChain() then return "empty"
    return ""
end function

sub ls_updateHints()
    area = ls_area()
    h = []
    if area = "channels" then
        okLabel = live_t("live.hintPreview")
        i = m.channelsList.itemFocused
        if i >= 0 and i < m.items.Count() then
            ref = mdl_ref(m.sourceId, "live", u_text(m.items[i].id))
            if live_okAction(ls_previewOn(), m.preview.ref, m.preview.state, ref) = "full" then okLabel = live_t("live.hintFull")
        end if
        h.Push(nav_hint(str_t("hint.ok"), okLabel))
        h.Push(nav_hint(str_t("hint.play"), live_t("live.hintFull")))
        h.Push(nav_hint(str_t("hint.options"), str_t("hint.more")))
        h.Push(nav_hint(str_t("hint.revfwd"), str_t("hint.page")))
        h.Push(nav_hint(str_t("hint.left"), live_t("live.hintGroups")))
    else if area = "groups" then
        h.Push(nav_hint(str_t("hint.ok"), str_t("hint.open")))
        h.Push(nav_hint(str_t("hint.right"), live_t("live.hintChannels")))
        h.Push(nav_hint(str_t("hint.options"), str_t("hint.more")))
        if m.sourceButton.visible then h.Push(nav_hint(str_t("hint.updown"), live_t("live.hintSource")))
        h.Push(nav_hint(str_t("hint.left"), str_t("hint.menu")))
    else if area = "source" then
        h.Push(nav_hint(str_t("hint.ok"), live_t("live.sourcePick")))
        h.Push(nav_hint(str_t("hint.updown"), live_t("live.hintGroups")))
        h.Push(nav_hint(str_t("hint.left"), str_t("hint.menu")))
    else if area = "empty" then
        h.Push(nav_hint(str_t("hint.ok"), m.listEmpty.actionLabel))
        if m.column.Count() > 0 then h.Push(nav_hint(str_t("hint.left"), live_t("live.hintGroups")))
    else
        h.Push(nav_hint(str_t("hint.left"), str_t("hint.menu")))
        h.Push(nav_hint(str_t("hint.back"), str_t("nav.home")))
    end if
    text = FormatJson(h)
    if text = m.hintsText then return
    m.hintsText = text
    m.top.hints = h
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    area = ls_area()
    if area = "channels" then
        if key = "left" then
            col = live_columnIndex(m.column, m.groupId)
            if col >= 0 then m.groupsList.jumpToItem = col
            m.groupsList.setFocus(true)
            return true
        else if key = "right" then
            return true
        else if key = "up" then
            if m.sourceButton.visible then
                m.sourceButton.setFocus(true)
                ls_updateHints()
            end if
            return true
        else if key = "play" then
            i = m.channelsList.itemFocused
            if i >= 0 and i < m.items.Count() then ls_channelAction("play", i)
            return true
        else if key = "options" then
            ls_channelMenu(m.channelsList.itemFocused)
            return true
        else if key = "rewind" or key = "fastforward" then
            ls_page(m.channelsList, m.items.Count(), key, 8)
            return true
        end if
    else if area = "groups" then
        if key = "right" then
            ls_enterChannels()
            return true
        else if key = "up" then
            if m.sourceButton.visible then
                m.sourceButton.setFocus(true)
                ls_updateHints()
            end if
            return true
        else if key = "options" then
            ls_groupMenu(m.groupsList.itemFocused)
            return true
        else if key = "rewind" or key = "fastforward" then
            ls_page(m.groupsList, m.column.Count(), key, 12)
            return true
        end if
    else if area = "source" then
        if key = "down" then
            m.groupsList.setFocus(true)
            return true
        else if key = "options" then
            return true
        end if
    else if area = "empty" then
        if key = "left" and m.column.Count() > 0 then
            m.groupsList.setFocus(true)
            return true
        else if key = "up" and m.sourceButton.visible then
            m.sourceButton.setFocus(true)
            ls_updateHints()
            return true
        else if key = "options" then
            return true
        end if
    else if key = "options" then
        return true
    end if
    return false
end function

sub ls_page(list as object, count as integer, key as string, size as integer)
    if count = 0 then return
    pages = 1
    if key = "rewind" then pages = -1
    list.jumpToItem = u_pageIndex(list.itemFocused, pages, size, count)
end sub
