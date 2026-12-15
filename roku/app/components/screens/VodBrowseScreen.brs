' VodBrowseScreen (owner: vod): Movies or Series. See VodBrowseScreen.xml for what it shows.
' params: { kind: "movie" | "series" } (from the rail), plus { sourceId?, groupIndex? }
'
' Flow: sources with this kind -> cat_send "groups" (the Catalog worker syncs a source that has no
' catalog yet; the spinner shows m.global.syncProgress) -> category column -> the VodTask opens a
' view (filter, sort) and hands it over 50 posters at a time as focus nears the end. Marks
' (watched, resume, My List) come from the Store on this thread and go to the task with each open.
' Focus moves only while this screen holds it (never from a late answer while covered or while a
' dialog is open).

sub init()
    m.titleLabel = m.top.findNode("title")
    m.summary = m.top.findNode("summary")
    m.sourceButton = m.top.findNode("sourceButton")
    m.categories = m.top.findNode("categories")
    m.grid = m.top.findNode("grid")
    m.spinner = m.top.findNode("spinner")
    m.empty = m.top.findNode("empty")
    m.catTimer = m.top.findNode("catTimer")
    m.task = m.top.findNode("vodtask")
    c = th_colors()
    vod_style(m.titleLabel, "headline", true, c.fg)
    vod_style(m.summary, "body", false, c.fgMuted)
    m.titleLabel.text = str_t("nav.movies")

    m.kind = "movie"
    m.sources = []
    m.source = invalid
    m.groups = []
    m.groupRefs = []
    m.categoryList = []
    m.catIndex = -1
    m.catId = ""
    m.sort = "added"
    m.hideWatched = false
    m.decade = 0
    m.decades = []
    m.marks = invalid
    m.groupsReq = ""
    m.groupsQuiet = false
    m.openReq = ""
    m.pageReq = ""
    m.viewId = ""
    m.total = 0
    m.loaded = 0
    m.pendingFocus = -1
    m.focusGridOnLoad = false
    m.userMoved = false
    m.hidden = false
    m.dirty = false
    m.emptyAction = ""
    m.missingRetry = 0
    m.wantSourceId = ""
    m.wantGroupIndex = -1
    m.lastHints = ""
    m.cols = 5
    m.rows = 2
    m.pageSize = 50

    m.categories.observeField("itemFocused", "onCatFocused")
    m.categories.observeField("itemSelected", "onCatSelected")
    m.grid.observeField("itemFocused", "onGridFocused")
    m.grid.observeField("itemSelected", "onGridSelected")
    m.catTimer.observeField("fire", "onCatTimer")
    m.sourceButton.observeField("selected", "onSourceButton")
    m.empty.observeField("action", "onEmptyAction")
    m.task.observeField("loadProgress", "onLoadProgress")
    m.top.observeField("focusedChild", "onFocusChange")
    m.seenSources = -1
    m.task.control = "run"
    vb_hints()
end sub

sub onShow(params as object)
    m.hidden = false
    vb_watchGlobals(true)
    if params.returning = true then
        ' A source changed while something covered this screen: reload on the way back.
        if m.seenSources >= 0 and m.seenSources <> u_num(m.global.sourcesChanged) then m.dirty = true
        vb_onReturn()
        return
    end if
    if u_str(params.kind) = "series" then
        m.kind = "series"
        m.titleLabel.text = str_t("nav.series")
    else
        m.kind = "movie"
        m.titleLabel.text = str_t("nav.movies")
    end if
    m.sort = vod_sortKey(st_getSetting("vodSort"))
    m.hideWatched = u_bool(st_getSetting("vodHideWatched"))
    m.wantSourceId = u_text(params.sourceId)
    if params.DoesExist("groupIndex") then m.wantGroupIndex = u_num(params.groupIndex)
    vb_loadSources(false)
end sub

sub onHide()
    m.hidden = true
    if m.groupsReq <> "" or m.openReq <> "" or m.pageReq <> "" or u_str(m.lazyReq) <> "" then
        m.dirty = true
        if m.groupsReq <> "" then cat_cancel(m.groupsReq)
        m.groupsReq = ""
        vb_cancelView()
    end if
    m.catTimer.control = "stop"
    vb_watchGlobals(false)
    if m.global <> invalid then m.seenSources = u_num(m.global.sourcesChanged)
end sub

' m.global observers live while the screen is shown (onShow to onHide, which also runs when it is
' removed), so a screen that is gone stops reacting and can be freed.
sub vb_watchGlobals(on as boolean)
    g = m.global
    if g = invalid then return
    for each f in [["sourcesChanged", "onSourcesChanged"], ["syncProgress", "onSyncProgress"]]
        if g.hasField(f[0]) then
            g.unobserveFieldScoped(f[0])
            if on then g.observeFieldScoped(f[0], f[1])
        end if
    end for
end sub

' ---- sources and groups ------------------------------------------------------------------------

' The sources that have (or may have, before their first sync) titles of this kind; picks one and
' loads its groups. quiet keeps what is on screen until the new groups arrive.
sub vb_loadSources(quiet as boolean)
    all = st_sources()
    m.sources = []
    for each s in all
        counts = u_aa(s.counts)
        if u_num(s.lastSync) <= 0 or u_num(counts.Lookup(m.kind)) <> 0 then m.sources.Push(s)
    end for
    if all.Count() = 0 then
        vb_showNoSources(vod_t("vod.noSources.title"), vod_t("vod.noSources.body"))
        return
    end if
    if m.sources.Count() = 0 then
        vb_showNoSources(vod_t("vod.noKind." + m.kind), vod_t("vod.noKind.body"))
        return
    end if
    current = ""
    if m.source <> invalid then current = m.source.id
    pick = invalid
    for each id in [m.wantSourceId, current, u_str(st_getSetting("vodSource"))]
        if pick = invalid and id <> "" then
            for each s in m.sources
                if s.id = id then pick = s
            end for
        end if
    end for
    if pick = invalid then pick = m.sources[0]
    m.wantSourceId = ""
    changed = (current <> pick.id)
    m.source = pick
    several = m.sources.Count() > 1
    m.sourceButton.visible = several
    m.sourceButton.text = vb_sourceName(pick)
    if several then
        m.categories.translation = [208, 212]
        m.categories.numRows = 11
    else
        m.categories.translation = [208, 140]
        m.categories.numRows = 12
        if m.sourceButton.hasFocus() then vb_focus(m.categories)
    end if
    if changed then
        m.catId = ""
        m.catIndex = -1
    end if
    vb_loadGroups(quiet and not changed)
end sub

function vb_sourceName(s as dynamic) as string
    if s = invalid then return ""
    name = u_str(s.name)
    if name = "" then name = u_str(s.type)
    return name
end function

sub vb_loadGroups(quiet as boolean)
    if m.source = invalid then return
    if m.groupsReq <> "" then cat_cancel(m.groupsReq)
    quiet = quiet and m.categoryList.Count() > 0
    m.groupsQuiet = quiet
    if not quiet then
        vb_cancelView()
        m.categoryList = []
        m.catIndex = -1
        m.categories.content = CreateObject("roSGNode", "ContentNode")
        m.grid.content = CreateObject("roSGNode", "ContentNode")
        m.viewId = ""
        m.total = 0
        m.loaded = 0
        vb_hideEmpty()
        vb_showSpinner(vod_t("vod.loadingCategories"))
    end if
    m.groupsReq = cat_send("groups", { sourceId: m.source.id, kind: m.kind }, m.top, "onGroups")
    vb_summary()
end sub

' A first sync can take a while: the spinner says what it is doing.
sub onSyncProgress()
    if m.groupsReq = "" or m.groupsQuiet or m.source = invalid then return
    p = m.global.syncProgress
    if type(p) <> "roAssociativeArray" then return
    if u_str(p.sourceId) <> m.source.id or not u_bool(p.active) then return
    stage = str_t("sync.stage." + u_str(p.stage))
    total = u_num(p.total)
    if total > 0 then
        m.spinner.text = vod_f("vod.syncingCount", { name: vb_sourceName(m.source), stage: stage, done: vod_thousands(u_num(p.done)), total: vod_thousands(total) })
    else
        m.spinner.text = vod_f("vod.syncing", { name: vb_sourceName(m.source), stage: stage })
    end if
end sub

sub onGroups(res as object)
    if res.reqId <> m.groupsReq then return
    m.groupsReq = ""
    quiet = m.groupsQuiet
    if not res.ok then
        if quiet then return
        vb_hideSpinner()
        vb_showError(res.error, "retryGroups")
        return
    end if
    visible = []
    for each g in par_filterGroups(u_arr(res.data), m.source.id, m.kind)
        ' -1: a group fetched on demand, not opened yet.
        if u_num(g.count) <> 0 then visible.Push(g)
    end for
    m.groups = visible
    m.groupRefs = []
    for i = 0 to visible.Count() - 1
        index = i
        if visible[i].DoesExist("index") then index = u_num(visible[i].index)
        m.groupRefs.Push({ index: index, name: u_text(visible[i].name) })
    end for
    m.marks = vb_readMarks()
    keepId = m.catId
    vb_buildCategories()

    want = keepId
    if m.wantGroupIndex >= 0 then
        want = "g" + m.wantGroupIndex.ToStr()
        m.wantGroupIndex = -1
        m.focusGridOnLoad = true
    end if
    index = vod_categoryIndex(m.categoryList, want)
    if index < 0 then index = vb_defaultCategory()
    m.categories.jumpToItem = index
    if quiet and m.categoryList[index].id = keepId then
        vb_setActive(index)
        vb_open(m.grid.itemFocused, true)
    else
        vb_hideSpinner()
        vb_setActive(index)
        vb_open(-1, false)
    end if
    vb_fixFocus()
end sub

' The category to open first: the first one, except on a source whose groups are fetched on
' demand with nothing to continue, where it is the first provider category.
function vb_defaultCategory() as integer
    if vod_isLazy(m.groups) and m.marks.continueRefs.Count() = 0 then
        for i = 0 to m.categoryList.Count() - 1
            if m.categoryList[i].groupIndex >= 0 then return i
        end for
    end if
    return 0
end function

sub vb_buildCategories()
    counts = { all: vod_totalCount(m.groups), mylist: m.marks.mylistRefs.Count() }
    counts["continue"] = m.marks.continueRefs.Count()
    m.categoryList = vod_categories(m.kind, m.groups, counts)
    content = CreateObject("roSGNode", "ContentNode")
    for each cat in m.categoryList
        n = content.createChild("ContentNode")
        n.title = cat.name
        n.addFields({ count: vb_countText(cat.count), active: false })
    end for
    m.catIndex = -1
    m.categories.content = content
end sub

function vb_countText(count as integer) as string
    if count < 0 then return ""
    return vod_thousands(count)
end function

' The Store's marks for this kind and source.
function vb_readMarks() as object
    watched = vod_watchedSet(st_list("watched"))
    positions = st_positionsNewestFirst()
    sid = ""
    if m.source <> invalid then sid = m.source.id
    return {
        watched: watched,
        positions: positions,
        progress: vod_progressMap(positions, watched, m.kind, sid),
        continueRefs: vod_continueRefs(positions, watched, m.kind, sid),
        mylistRefs: vod_myListRefs(st_list("mylist"), m.kind, sid)
    }
end function

' ---- categories --------------------------------------------------------------------------------

sub onCatFocused()
    m.catTimer.control = "stop"
    m.catTimer.control = "start"
end sub

' Browsing the column opens the category it rests on (after a short pause, so scrolling past
' categories doesn't load each one).
sub onCatTimer()
    i = m.categories.itemFocused
    if i >= 0 and i < m.categoryList.Count() and i <> m.catIndex then vb_selectCategory(i)
end sub

sub onCatSelected()
    m.catTimer.control = "stop"
    i = m.categories.itemSelected
    if i < 0 or i >= m.categoryList.Count() then return
    if i <> m.catIndex then
        m.focusGridOnLoad = true
        vb_selectCategory(i)
    else if m.total > 0 then
        vb_focus(m.grid)
    else if m.empty.visible and m.emptyAction <> "" then
        vb_focus(m.empty)
    end if
end sub

sub vb_selectCategory(index as integer)
    vb_setActive(index)
    vb_open(-1, false)
end sub

sub vb_setActive(index as integer)
    content = m.categories.content
    if content = invalid then return
    if m.catIndex >= 0 and m.catIndex < content.getChildCount() then content.getChild(m.catIndex).active = false
    m.catIndex = index
    m.catId = m.categoryList[index].id
    if index < content.getChildCount() then content.getChild(index).active = true
end sub

' The counts of Continue watching and My List follow the marks; a special category shows how
' many titles it holds once opened without filters.
sub vb_updateCounts()
    content = m.categories.content
    if content = invalid or content.getChildCount() = 0 or m.marks = invalid then return
    ' On-demand sources omit All, so Continue watching starts at index zero.
    first = vod_categoryIndex(m.categoryList, "continue")
    if first < 0 or first + 1 >= content.getChildCount() then return
    content.getChild(first).count = vb_countText(m.marks.continueRefs.Count())
    content.getChild(first + 1).count = vb_countText(m.marks.mylistRefs.Count())
    if m.viewId <> "" and vod_isSpecialCategory(m.catId) and not m.hideWatched and m.decade = 0 and m.catIndex >= 0 then
        content.getChild(m.catIndex).count = vb_countText(m.total)
    end if
end sub

' ---- the grid ----------------------------------------------------------------------------------

sub vb_cancelView()
    if m.openReq <> "" then cat_cancel(m.openReq)
    if m.pageReq <> "" then cat_cancel(m.pageReq)
    if u_str(m.lazyReq) <> "" then cat_cancel(m.lazyReq)
    m.openReq = ""
    m.pageReq = ""
    m.lazyReq = ""
    m.lazyArgs = invalid
end sub

' Asks the task for the current category's view. focusIndex: the poster to focus when it arrives
' (-1 for the first). quiet keeps the old posters on screen until then (marks refresh, reload).
sub vb_open(focusIndex as integer, quiet as boolean)
    if m.catIndex < 0 or m.source = invalid then return
    vb_cancelView()
    cat = m.categoryList[m.catIndex]
    order = []
    if cat.id = "continue" then order = m.marks.continueRefs
    if cat.id = "mylist" then order = m.marks.mylistRefs
    size = m.pageSize
    if focusIndex + 30 > size then size = focusIndex + 30
    m.pendingFocus = focusIndex
    if not quiet then
        m.viewId = ""
        m.total = 0
        m.loaded = 0
        m.grid.content = CreateObject("roSGNode", "ContentNode")
        vb_hideEmpty()
        vb_showSpinner(vod_t("vod.loadingTitles"))
    end if
    args = {
        sourceId: m.source.id,
        kind: m.kind,
        category: cat.id,
        groupIndex: cat.groupIndex,
        groupName: cat.groupName,
        groups: m.groupRefs,
        sort: m.sort,
        hideWatched: m.hideWatched,
        decade: m.decade,
        watched: m.marks.watched,
        progress: m.marks.progress,
        order: order,
        pageSize: size
    }
    if u_bool(cat.lazy) then
        ' A group fetched on demand: the Catalog worker fetches it first (from its cache when it
        ' already has it), then the task builds the view.
        m.lazyArgs = args
        ' On a missing-file retry, ask the worker to validate the contents too.
        request = { sourceId: m.source.id, kind: m.kind, groupIndex: cat.groupIndex, ensureCached: m.missingRetry = 0 }
        m.lazyReq = cat_send("items", request, m.top, "onLazyItems")
    else
        m.openReq = cat_sendTo(m.task, "open", args, m.top, "onOpened")
    end if
    vb_summary()
end sub

sub onLazyItems(res as object)
    if res.reqId <> u_str(m.lazyReq) then return
    m.lazyReq = ""
    args = m.lazyArgs
    m.lazyArgs = invalid
    if not res.ok then
        vb_hideSpinner()
        vb_showError(res.error, "retryOpen")
        return
    end if
    m.openReq = cat_sendTo(m.task, "open", args, m.top, "onOpened")
end sub

sub onLoadProgress()
    if m.openReq = "" or not m.spinner.active then return
    p = m.task.loadProgress
    if type(p) <> "roAssociativeArray" or u_num(p.total) <= 0 then return
    pct = (u_num(p.done) * 100) \ u_num(p.total)
    m.spinner.text = vod_t("vod.loadingTitles") + " " + pct.ToStr() + "%"
end sub

sub onOpened(res as object)
    if res.reqId <> m.openReq then return
    m.openReq = ""
    vb_hideSpinner()
    if not res.ok then
        code = u_str(u_aa(res.error).code)
        if code = "notFound" and m.missingRetry < 1 then
            ' The cached catalog is gone: ask the Catalog worker again, which syncs.
            m.missingRetry = m.missingRetry + 1
            vb_loadGroups(false)
            return
        end if
        vb_showError(res.error, "retryOpen")
        return
    end if
    m.missingRetry = 0
    d = res.data
    m.viewId = u_str(d.viewId)
    m.total = u_num(d.count)
    m.decades = u_arr(d.decades)
    content = CreateObject("roSGNode", "ContentNode")
    content.appendChildren(vb_nodes(u_arr(d.page)))
    m.loaded = content.getChildCount()
    m.grid.content = content
    vb_updateCounts()
    if m.total = 0 then
        vb_showEmptyCategory()
    else
        vb_hideEmpty()
        if m.pendingFocus > 0 then m.grid.jumpToItem = u_clamp(m.pendingFocus, 0, m.loaded - 1)
        if m.focusGridOnLoad or not m.userMoved then vb_focus(m.grid)
    end if
    m.focusGridOnLoad = false
    m.pendingFocus = -1
    vb_summary()
    vb_hints()
end sub

' Poster ContentNodes from the task's entries.
function vb_nodes(entries as object) as object
    out = []
    for each e in entries
        n = CreateObject("roSGNode", "ContentNode")
        n.title = u_str(e.title)
        n.HDPosterUrl = u_str(e.poster)
        n.addFields({ ref: u_str(e.ref), groupName: u_str(e.groupName), meta: u_str(e.meta), progress: u_float(e.progress), watched: e.watched = true, item: u_aa(e.item) })
        out.Push(n)
    end for
    return out
end function

sub onGridFocused()
    if m.hidden then return
    vb_summary()
    i = m.grid.itemFocused
    if m.pageReq = "" and m.viewId <> "" and m.loaded < m.total and i >= m.loaded - 20 then
        m.pageReq = cat_sendTo(m.task, "page", { viewId: m.viewId, offset: m.loaded, count: m.pageSize }, m.top, "onPage")
    end if
end sub

sub onPage(res as object)
    if res.reqId <> m.pageReq then return
    m.pageReq = ""
    if not res.ok then return
    d = res.data
    if u_str(d.viewId) <> m.viewId or u_num(d.offset) <> m.loaded then return
    content = m.grid.content
    if content = invalid then return
    content.appendChildren(vb_nodes(u_arr(d.page)))
    m.loaded = content.getChildCount()
    onGridFocused()
end sub

function vb_focusedNode() as dynamic
    return vb_nodeAt(m.grid.itemFocused, "")
end function

' The poster node at index (checked against ref when one is given), or invalid.
function vb_nodeAt(index as integer, ref as string) as dynamic
    content = m.grid.content
    if content = invalid or index < 0 or index >= content.getChildCount() then return invalid
    n = content.getChild(index)
    if ref <> "" and n.ref <> ref then return invalid
    return n
end function

sub onGridSelected()
    vb_openNode(vb_nodeAt(m.grid.itemSelected, ""), m.grid.itemSelected, "open")
end sub

' Opens (or, for a movie with Play, plays) a poster, asking for the PIN first when it is locked.
sub vb_openNode(node as dynamic, index as integer, action as string)
    if node = invalid or m.source = invalid then return
    if par_needsPin(node.ref, node.groupName) then
        vod_askPin({ action: action, index: index, ref: node.ref })
        return
    end if
    vb_act(node, action)
end sub

sub vb_act(node as object, action as string)
    item = node.item
    if action = "play" and m.kind = "movie" then
        resumeAt = vod_resumeOf(m.marks.positions, m.marks.watched, node.ref)
        nav_play(vod_movieRequest(m.source.id, item, invalid, resumeAt))
        return
    end if
    screen = "MovieDetailScreen"
    if m.kind = "series" then screen = "SeriesDetailScreen"
    nav_push(screen, { sourceId: m.source.id, item: item, groupName: node.groupName, unlocked: true })
end sub

' Marks changed (here, on a detail page or in the player): redraw ticks and bars, or reload the
' view when they decide what it holds.
sub vb_refreshMarks()
    if m.source = invalid or m.catIndex < 0 then return
    m.marks = vb_readMarks()
    vb_updateCounts()
    if m.catId = "continue" or m.catId = "mylist" or m.hideWatched then
        vb_open(m.grid.itemFocused, true)
        return
    end if
    content = m.grid.content
    if content = invalid then return
    for i = 0 to content.getChildCount() - 1
        n = content.getChild(i)
        prog = 0.0
        p = m.marks.progress.Lookup(n.ref)
        if p <> invalid then prog = u_float(p)
        w = m.marks.watched.DoesExist(n.ref)
        if n.progress <> prog then n.progress = prog
        if n.watched <> w then n.watched = w
    end for
end sub

sub vb_onReturn()
    if m.dirty then
        m.dirty = false
        vb_loadSources(true)
        return
    end if
    vb_refreshMarks()
    vb_hints()
end sub

sub onSourcesChanged()
    if m.hidden then
        m.dirty = true
    else
        vb_loadSources(true)
    end if
end sub

' ---- empty, error, spinner ---------------------------------------------------------------------

sub vb_showSpinner(text as string)
    m.spinner.text = text
    m.spinner.active = true
end sub

sub vb_hideSpinner()
    m.spinner.active = false
end sub

sub vb_showEmpty(icon as string, title as string, message as string, actionLabel as string, action as string)
    m.empty.icon = icon
    m.empty.title = title
    m.empty.message = message
    m.empty.actionLabel = actionLabel
    m.emptyAction = action
    m.empty.visible = true
    if m.grid.hasFocus() then
        if action <> "" then
            vb_focus(m.empty)
        else
            vb_focus(m.categories)
        end if
    end if
    vb_hints()
end sub

sub vb_hideEmpty()
    m.empty.visible = false
    m.emptyAction = ""
    vb_fixFocus()
end sub

sub vb_showError(err as dynamic, action as string)
    vb_showEmpty("alert", vod_t("vod.loadFailed." + m.kind), str_errorOf(err), str_t("common.retry"), action)
    if m.categoryList.Count() = 0 or not m.categories.hasFocus() then vb_focus(m.empty)
end sub

sub vb_showEmptyCategory()
    if m.hideWatched or m.decade > 0 then
        vb_showEmpty("info", vod_t("vod.empty.filtered"), vod_t("vod.empty.filteredBody"), vod_t("vod.clearFilters"), "clear")
        return
    end if
    id = m.catId
    if id = "continue" or id = "mylist" or id = "recent" then
        icon = "movies"
        if m.kind = "series" then icon = "series"
        vb_showEmpty(icon, vod_t("vod.empty." + id), vod_t("vod.empty." + id + "Body"), "", "")
    else
        vb_showEmpty("info", vod_t("vod.empty.group"), vod_t("vod.empty.groupBody"), "", "")
    end if
end sub

sub vb_showNoSources(title as string, message as string)
    if m.groupsReq <> "" then cat_cancel(m.groupsReq)
    m.groupsReq = ""
    vb_cancelView()
    m.source = invalid
    m.categoryList = []
    m.catIndex = -1
    m.catId = ""
    m.categories.content = CreateObject("roSGNode", "ContentNode")
    m.grid.content = CreateObject("roSGNode", "ContentNode")
    m.viewId = ""
    m.total = 0
    m.loaded = 0
    m.sourceButton.visible = false
    vb_hideSpinner()
    icon = "movies"
    if m.kind = "series" then icon = "series"
    vb_showEmpty(icon, title, message, vod_t("vod.openSources"), "sources")
    vb_focus(m.empty)
    vb_summary()
end sub

sub onEmptyAction()
    a = m.emptyAction
    if a = "sources" then
        nav_go("sources")
    else if a = "retryGroups" then
        vb_loadGroups(false)
    else if a = "retryOpen" then
        m.focusGridOnLoad = true
        vb_open(-1, false)
    else if a = "clear" then
        m.decade = 0
        if m.hideWatched then
            m.hideWatched = false
            st_setSetting("vodHideWatched", false)
        end if
        m.focusGridOnLoad = true
        vb_open(-1, false)
    end if
end sub

sub onSourceButton()
    vb_sourceMenu({ area: "source" })
end sub

' ---- focus, keys, hints ------------------------------------------------------------------------

' Moves focus only while this screen holds it: never from a late answer while a pushed screen, the
' player or a dialog is on top.
sub vb_focus(node as object)
    if m.hidden or not m.top.isInFocusChain() then return
    node.setFocus(true)
end sub

' The default focus target; the screen root itself while nothing can take focus (keys still reach
' onKeyEvent there).
sub vb_focusDefault()
    if m.categoryList.Count() > 0 then
        vb_focus(m.categories)
    else if m.empty.visible then
        vb_focus(m.empty)
    else if m.sourceButton.visible then
        vb_focus(m.sourceButton)
    else if not m.top.hasFocus() then
        vb_focus(m.top)
    end if
end sub

' Moves focus to the default target when it rests on the root or on something hidden.
sub vb_fixFocus()
    area = vb_area()
    stray = (area = "none") or (area = "empty" and not m.empty.visible) or (area = "source" and not m.sourceButton.visible)
    if stray then vb_focusDefault()
end sub

function vb_area() as string
    if m.grid.isInFocusChain() then return "grid"
    if m.categories.isInFocusChain() then return "categories"
    if m.sourceButton.isInFocusChain() then return "source"
    if m.empty.isInFocusChain() then return "empty"
    return "none"
end function

sub onFocusChange()
    if m.top.hasFocus() then vb_focusDefault()
    vb_hints()
    vb_summary()
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    m.userMoved = true
    area = vb_area()
    if key = "options" then
        vb_showOptions(area)
        return true
    end if
    if area = "grid" then
        if key = "left" or key = "back" then
            m.categories.setFocus(true)
            return true
        end if
        if key = "rewind" or key = "fastforward" then
            pages = 1
            if key = "rewind" then pages = -1
            m.grid.jumpToItem = vod_pageJump(m.grid.itemFocused, pages, m.cols, m.rows, m.loaded)
            return true
        end if
        if key = "play" then
            vb_openNode(vb_focusedNode(), m.grid.itemFocused, "play")
            return true
        end if
        return false
    end if
    if area = "categories" then
        if key = "right" then
            if m.total > 0 then
                m.grid.setFocus(true)
            else if m.empty.visible and m.emptyAction <> "" then
                m.empty.setFocus(true)
            end if
            return true
        end if
        if key = "up" and m.sourceButton.visible then
            m.sourceButton.setFocus(true)
            return true
        end if
        if key = "rewind" or key = "fastforward" then
            n = m.categories.numRows
            if key = "rewind" then n = -n
            m.categories.jumpToItem = u_clamp(m.categories.itemFocused + n, 0, m.categoryList.Count() - 1)
            return true
        end if
        return false
    end if
    if area = "source" then
        if key = "down" and m.categoryList.Count() > 0 then
            m.categories.setFocus(true)
            return true
        end if
        if key = "right" and m.total > 0 then
            m.grid.setFocus(true)
            return true
        end if
        return false
    end if
    if area = "empty" then
        if (key = "left" or key = "back") and m.categoryList.Count() > 0 then
            m.categories.setFocus(true)
            return true
        end if
        if key = "up" and m.sourceButton.visible then
            m.sourceButton.setFocus(true)
            return true
        end if
        return false
    end if
    if key = "right" or key = "up" or key = "down" or key = "OK" then
        vb_focusDefault()
        return true
    end if
    return false
end function

sub vb_hints()
    area = vb_area()
    h = []
    if area = "grid" then
        h.Push(nav_hint(str_t("hint.ok"), str_t("hint.open")))
        if m.kind = "movie" then h.Push(nav_hint(str_t("hint.play"), vod_t("vod.play")))
        h.Push(nav_hint(str_t("hint.options"), vod_t("vod.options")))
        h.Push(nav_hint(str_t("hint.revfwd"), vod_t("vod.hint.page")))
        h.Push(nav_hint(str_t("hint.back"), vod_t("vod.hint.categories")))
    else if area = "empty" and m.emptyAction <> "" then
        h.Push(nav_hint(str_t("hint.ok"), m.empty.actionLabel))
        if m.categoryList.Count() > 0 then
            h.Push(nav_hint(str_t("hint.left"), vod_t("vod.hint.categories")))
        else
            h.Push(nav_hint(str_t("hint.left"), str_t("hint.menu")))
        end if
        h.Push(nav_hint(str_t("hint.back"), str_t("nav.home")))
    else
        h.Push(nav_hint(str_t("hint.ok"), str_t("hint.select")))
        if m.source <> invalid then h.Push(nav_hint(str_t("hint.options"), vod_t("vod.options")))
        h.Push(nav_hint(str_t("hint.left"), str_t("hint.menu")))
        h.Push(nav_hint(str_t("hint.back"), str_t("nav.home")))
    end if
    text = FormatJson(h)
    if text = m.lastHints then return
    m.lastHints = text
    m.top.hints = h
end sub

' The line right of the title: source, title count (or position while browsing posters), sort,
' filters.
sub vb_summary()
    parts = []
    if m.source = invalid then
        m.summary.text = ""
        return
    end if
    if m.sources.Count() > 1 then parts.Push(vb_sourceName(m.source))
    if m.viewId <> "" then
        if m.total > 0 and m.grid.hasFocus() then
            parts.Push(vod_f("vod.position", { at: vod_thousands(m.grid.itemFocused + 1), count: vod_thousands(m.total) }))
        else
            parts.Push(vod_titlesText(m.total))
        end if
    end if
    parts.Push(vod_sortName(m.sort))
    if m.decade > 0 then parts.Push(vod_decadeLabel(m.decade))
    if m.hideWatched then parts.Push(vod_t("vod.hidingWatched"))
    m.summary.text = u_join(parts, "  ·  ")
end sub

' ---- options -----------------------------------------------------------------------------------

sub vb_showOptions(area as string)
    if m.source = invalid then return
    items = []
    context = { area: area }
    title = vod_t("vod.options")
    if area = "grid" then
        node = vb_focusedNode()
        if node <> invalid then
            title = node.title
            context.index = m.grid.itemFocused
            context.ref = node.ref
            if st_inMyList(node.ref) then
                items.Push({ id: "mylist", label: vod_t("vod.removeMyList") })
            else
                items.Push({ id: "mylist", label: vod_t("vod.addMyList") })
            end if
            if m.marks.watched.DoesExist(node.ref) then
                items.Push({ id: "watched", label: vod_t("vod.markUnwatched") })
            else
                items.Push({ id: "watched", label: vod_t("vod.markWatched") })
            end if
        end if
    end if
    items.Push({ id: "sort", label: vod_f("vod.sortLabel", { name: vod_sortName(m.sort) }) })
    items.Push({ id: "decade", label: vod_f("vod.years", { name: vod_decadeLabel(m.decade) }) })
    if m.hideWatched then
        items.Push({ id: "hideWatched", label: vod_t("vod.hideWatchedOn") })
    else
        items.Push({ id: "hideWatched", label: vod_t("vod.hideWatchedOff") })
    end if
    if m.sources.Count() > 1 then items.Push({ id: "source", label: vod_f("vod.sourceLabel", { name: vb_sourceName(m.source) }) })
    items.Push({ id: "refresh", label: vod_f("vod.refresh", { name: vb_sourceName(m.source) }) })
    vod_showMenu(title, items, context)
end sub

sub vb_sourceMenu(context as object)
    items = []
    current = ""
    if m.source <> invalid then current = m.source.id
    for each s in m.sources
        items.Push({ id: "source:" + s.id, label: vod_choiceLabel(vb_sourceName(s), s.id = current) })
    end for
    vod_showMenu(vod_t("vod.sourceTitle"), items, context)
end sub

' Menu choices and passed PIN checks (VodUi.brs), after the dialog has closed.
sub onDeferred(action as object)
    ctx = u_aa(action.context)
    if action.type = "pin" then
        node = vb_nodeAt(u_num(ctx.index), u_str(ctx.ref))
        if node <> invalid then vb_act(node, u_str(ctx.action))
        return
    end if
    if action.type <> "menu" or m.source = invalid then return
    id = u_str(action.id)
    if id = "mylist" or id = "watched" then
        node = vb_nodeAt(u_num(ctx.index), u_str(ctx.ref))
        if node = invalid then return
        if id = "mylist" then
            vod_toastMyList(st_toggleMyList(node.ref, node.title))
        else
            on = not m.marks.watched.DoesExist(node.ref)
            st_setWatched(node.ref, on)
            vod_toastWatched(on)
        end if
        vb_refreshMarks()
    else if id = "sort" then
        items = []
        for each k in vod_sortKeys()
            items.Push({ id: "sort:" + k, label: vod_choiceLabel(vod_sortName(k), k = m.sort) })
        end for
        vod_showMenu(vod_t("vod.sortTitle"), items, ctx)
    else if Left(id, 5) = "sort:" then
        m.sort = vod_sortKey(Mid(id, 6))
        st_setSetting("vodSort", m.sort)
        vb_reopen(ctx)
    else if id = "decade" then
        items = [{ id: "decade:0", label: vod_choiceLabel(vod_decadeLabel(0), m.decade = 0) }]
        for each d in m.decades
            label = vod_f("vod.decadeCount", { decade: d.decade, count: vod_thousands(d.count) })
            items.Push({ id: "decade:" + d.decade.ToStr(), label: vod_choiceLabel(label, d.decade = m.decade) })
        end for
        vod_showMenu(vod_t("vod.yearsTitle"), items, ctx)
    else if Left(id, 7) = "decade:" then
        m.decade = Val(Mid(id, 8), 10)
        vb_reopen(ctx)
    else if id = "hideWatched" then
        m.hideWatched = not m.hideWatched
        st_setSetting("vodHideWatched", m.hideWatched)
        vb_reopen(ctx)
    else if id = "source" then
        vb_sourceMenu(ctx)
    else if Left(id, 7) = "source:" then
        sid = Mid(id, 8)
        if sid <> m.source.id then
            st_setSetting("vodSource", sid)
            m.wantSourceId = sid
            m.decade = 0
            vb_loadSources(false)
        end if
    else if id = "refresh" then
        cat_send("sync", { sourceId: m.source.id, force: true }, m.top, "onRefreshed")
        nav_toast(vod_f("vod.refreshing", { name: vb_sourceName(m.source) }), "info")
    end if
end sub

' Reopens the view after a sort or filter change; focus goes back to the grid when it was there.
sub vb_reopen(ctx as object)
    if u_str(ctx.area) = "grid" then m.focusGridOnLoad = true
    vb_open(-1, false)
end sub

sub onRefreshed(res as object)
    name = vb_sourceName(m.source)
    if res.ok then
        nav_toast(str_f("sync.done", { name: name }), "success")
    else
        nav_toast(str_f("sync.failed", { name: name }) + " " + str_errorOf(res.error), "error")
    end if
end sub
