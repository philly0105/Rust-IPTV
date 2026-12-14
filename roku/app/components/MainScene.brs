' MainScene: setup, the Live TV lists and the player. Every server call goes through rpc() /
' rpcGet(), which run an RpcTask and route its answer by tag to onAnswer(). Answers that arrive
' after the user moved on (another source, group or channel) carry an old generation or token and
' are dropped.

sub init()
    m.PAGE = 200
    m.LOAD_AHEAD = 40

    m.setupView = m.top.FindNode("setupView")
    m.setupList = m.top.FindNode("setupList")
    m.setupStatus = m.top.FindNode("setupStatus")
    m.browserView = m.top.FindNode("browserView")
    m.sourcesHeader = m.top.FindNode("sourcesHeader")
    m.sourceList = m.top.FindNode("sourceList")
    m.groupsHeader = m.top.FindNode("groupsHeader")
    m.groupList = m.top.FindNode("groupList")
    m.channelsHeader = m.top.FindNode("channelsHeader")
    m.channelList = m.top.FindNode("channelList")
    m.channelsMessage = m.top.FindNode("channelsMessage")
    m.notice = m.top.FindNode("notice")
    m.video = m.top.FindNode("video")
    m.banner = m.top.FindNode("banner")
    m.bannerTitle = m.top.FindNode("bannerTitle")
    m.bannerLine = m.top.FindNode("bannerLine")
    m.bannerTimer = m.top.FindNode("bannerTimer")

    m.video.SetCertificatesFile("common:/certs/ca-bundle.crt")
    m.video.InitClientCertificates()
    m.video.ObserveField("state", "onVideoState")
    m.bannerTimer.ObserveField("fire", "onBannerTimer")
    m.setupList.ObserveField("itemSelected", "onSetupSelected")
    m.sourceList.ObserveField("itemFocused", "onSourceFocused")
    m.groupList.ObserveField("itemFocused", "onGroupFocused")
    m.channelList.ObserveField("itemFocused", "onChannelFocused")
    m.channelList.ObserveField("itemSelected", "onChannelSelected")

    m.pending = {}
    m.nextId = 0
    m.view = ""
    m.column = "channels"
    m.sources = []
    m.sourceIndex = 0
    m.groups = []
    m.groupIndex = 0
    m.sourceGen = 0
    m.listGen = 0
    m.playToken = 0
    m.playingIndex = -1
    m.epgOffset = 0
    m.base = ""
    m.auth = ""
    m.bannerSticky = false
    m.hasServer = false
    resetChannels()

    ' The saved server, from the channel's private registry section.
    reg = CreateObject("roRegistrySection", "server")
    m.addressInput = reg.Read("origin")
    m.user = reg.Read("user")
    m.password = reg.Read("password")
    origin = tsOriginFromInput(m.addressInput)
    if origin = invalid then
        showSetup("")
    else
        m.base = tsOriginString(origin)
        m.auth = tsBasicAuth(m.user, m.password)
        m.hasServer = true
        showBrowser()
        loadSources()
    end if
end sub

' ---- server calls ---------------------------------------------------------------------------

' Calls POST /api/rpc/{cmd} with `args` (invalid = null) and routes the answer to onAnswer(tag).
sub rpc(cmd as string, args as dynamic, tag as string, ctx as object)
    body = "null"
    if args <> invalid then body = FormatJson(args)
    send({ url: tsRpcUrl(m.base, cmd), method: "POST", body: body }, tag, ctx)
end sub

sub rpcGet(url as string, tag as string, ctx as object)
    send({ url: url, method: "GET", body: "" }, tag, ctx)
end sub

sub send(req as object, tag as string, ctx as object)
    m.nextId = m.nextId + 1
    id = m.nextId.ToStr()
    req.id = id
    req.auth = m.auth
    req.timeoutMs = 20000
    task = CreateObject("roSGNode", "RpcTask")
    task.request = req
    task.ObserveField("response", "onTaskResponse")
    m.pending[id] = { tag: tag, ctx: ctx, task: task }
    task.control = "run"
end sub

sub onTaskResponse(event as object)
    res = event.GetData()
    if res = invalid then return
    entry = m.pending.Lookup(res.id)
    if entry = invalid then return
    m.pending.Delete(res.id)
    entry.task.UnobserveField("response")
    onAnswer(entry.tag, entry.ctx, res)
end sub

sub onAnswer(tag as string, ctx as object, res as object)
    if tag = "health" then
        onHealth(res)
    else if tag = "settings" then
        if res.ok and type(res.data) = "roAssociativeArray" then m.epgOffset = tsNum(res.data.epgOffsetMinutes)
    else if tag = "sources" then
        onSources(res)
    else if tag = "groups" then
        onGroups(ctx, res)
    else if tag = "channels" then
        onChannels(ctx, res)
    else if tag = "nownext" then
        onNowNext(ctx, res)
    else if tag = "parental" then
        onParentalStatus(ctx, res)
    else if tag = "locked" then
        onLocked(ctx, res)
    else if tag = "stream" then
        onStream(ctx, res)
    else if tag = "item" then
        onItem(ctx, res)
    end if
end sub

' ---- setup ----------------------------------------------------------------------------------

sub showSetup(status as string)
    stopPlayback()
    m.view = "setup"
    m.browserView.visible = false
    m.setupView.visible = true
    m.setupStatus.text = status
    refreshSetupList()
    m.setupList.SetFocus(true)
end sub

sub refreshSetupList()
    address = m.addressInput
    if address = "" then address = "(not set)"
    user = m.user
    if user = "" then user = "(none)"
    pw = "(none)"
    if m.password <> "" then pw = String(Len(m.password), "*")
    root = CreateObject("roSGNode", "ContentNode")
    for each line in ["Server address:  " + address, "User name:  " + user, "Password:  " + pw, "Connect"]
        item = root.CreateChild("ContentNode")
        item.title = line
    end for
    focused = m.setupList.itemFocused
    m.setupList.content = root
    if focused > 0 then m.setupList.jumpToItem = focused
end sub

sub onSetupSelected()
    index = m.setupList.itemSelected
    if index = 0 then
        openKeyboard("address", "Server address", ["Such as http://192.168.1.20:7180"], m.addressInput, false)
    else if index = 1 then
        openKeyboard("user", "User name", ["Leave empty when the server has no password"], m.user, false)
    else if index = 2 then
        openKeyboard("password", "Password", ["Leave empty when the server has no password"], m.password, true)
    else
        connect()
    end if
end sub

sub openKeyboard(field as string, title as string, message as object, text as string, secret as boolean)
    dlg = CreateObject("roSGNode", "StandardKeyboardDialog")
    dlg.title = title
    dlg.message = message
    dlg.text = text
    dlg.buttons = ["OK", "Cancel"]
    if secret then
        dlg.keyboardDomain = "password"
        dlg.textEditBox.secureMode = true
    else
        dlg.keyboardDomain = "alphanumeric"
    end if
    dlg.ObserveField("buttonSelected", "onKeyboardButton")
    dlg.ObserveField("wasClosed", "onKeyboardClosed")
    m.keyboardField = field
    m.top.dialog = dlg
end sub

sub onKeyboardButton()
    dlg = m.top.dialog
    if dlg = invalid then return
    if dlg.buttonSelected = 0 then
        value = dlg.text
        if m.keyboardField = "address" then
            m.addressInput = value.Trim()
        else if m.keyboardField = "user" then
            m.user = value
        else if m.keyboardField = "password" then
            m.password = value
        end if
        refreshSetupList()
    end if
    dlg.close = true
end sub

sub onKeyboardClosed()
    m.setupList.SetFocus(true)
end sub

sub connect()
    origin = tsOriginFromInput(m.addressInput)
    if origin = invalid then
        m.setupStatus.text = "That isn't a web address. Type it like http://192.168.1.20:7180."
        return
    end if
    m.base = tsOriginString(origin)
    m.auth = tsBasicAuth(m.user, m.password)
    m.setupStatus.text = "Connecting to " + m.base + "..."
    rpcGet(m.base + "/api/health", "health", {})
end sub

sub onHealth(res as object)
    if m.view <> "setup" then return
    if not res.ok then
        m.setupStatus.text = tsErrorText(res.error)
        return
    end if
    if type(res.data) <> "roAssociativeArray" or res.data.ok <> true then
        m.setupStatus.text = "That address answered, but it isn't a Tsrust IPTV server."
        return
    end if
    m.addressInput = m.base
    reg = CreateObject("roRegistrySection", "server")
    reg.Write("origin", m.base)
    reg.Write("user", m.user)
    reg.Write("password", m.password)
    reg.Flush()
    m.hasServer = true
    showBrowser()
    loadSources()
end sub

' ---- lists ----------------------------------------------------------------------------------

sub showBrowser()
    m.view = "browser"
    m.setupView.visible = false
    m.browserView.visible = true
    m.video.visible = false
    m.banner.visible = false
    focusColumn(m.column)
end sub

sub loadSources()
    m.sourceGen = m.sourceGen + 1
    m.sources = []
    m.groups = []
    setListContent(m.sourceList, [])
    setListContent(m.groupList, [])
    resetChannels()
    layoutColumns()
    m.notice.text = ""
    m.channelsMessage.text = "Loading..."
    rpc("settings.get", invalid, "settings", {})
    rpc("sources.list", invalid, "sources", {})
end sub

sub onSources(res as object)
    if not res.ok then
        m.channelsMessage.text = tsErrorText(res.error) + Chr(10) + "Press * to change the server."
        return
    end if
    m.sources = tsLiveSources(res.data)
    if m.sources.Count() = 0 then
        m.channelsMessage.text = "No live TV sources yet. Add one in the app on your computer or phone."
        return
    end if
    names = []
    for each s in m.sources
        names.Push(tsStr(s.name))
    end for
    setListContent(m.sourceList, names)
    layoutColumns()
    m.column = "channels"
    selectSource(0)
    focusColumn("channels")
end sub

sub layoutColumns()
    many = m.sources.Count() > 1
    m.sourceList.visible = many
    m.sourcesHeader.visible = many
    groupsX = 96
    if many then groupsX = 496
    m.groupList.translation = [groupsX, 180]
    m.groupsHeader.translation = [groupsX, 130]
    m.channelList.translation = [groupsX + 480, 180]
    m.channelsHeader.translation = [groupsX + 480, 130]
    m.channelsMessage.translation = [groupsX + 480, 200]
    m.channelList.itemSize = [1824 - (groupsX + 480), 96]
end sub

sub onSourceFocused()
    index = m.sourceList.itemFocused
    if index >= 0 and index <> m.sourceIndex and index < m.sources.Count() then selectSource(index)
end sub

sub selectSource(index as integer)
    m.sourceIndex = index
    m.sourceGen = m.sourceGen + 1
    m.groups = []
    setListContent(m.groupList, [])
    resetChannels()
    m.channelsMessage.text = "Loading..."
    source = m.sources[index]
    rpc("catalog.categories", { sourceId: source.id, contentType: "live" }, "groups", { gen: m.sourceGen })
end sub

sub onGroups(ctx as object, res as object)
    if ctx.gen <> m.sourceGen then return
    if not res.ok then
        m.channelsMessage.text = tsErrorText(res.error)
        return
    end if
    m.groups = tsGroups(res.data, "All channels")
    names = []
    for each g in m.groups
        names.Push(g.name)
    end for
    m.groupIndex = -1
    setListContent(m.groupList, names)
    selectGroup(0)
end sub

sub onGroupFocused()
    index = m.groupList.itemFocused
    if index >= 0 and index <> m.groupIndex and index < m.groups.Count() then selectGroup(index)
end sub

sub selectGroup(index as integer)
    m.groupIndex = index
    resetChannels()
    m.channelsMessage.text = "Loading..."
    fetchPage(0, "list", -1)
end sub

sub resetChannels()
    m.listGen = m.listGen + 1
    m.channels = {}
    m.nowTitles = {}
    m.total = -1
    m.listLoaded = 0
    m.listRequested = false
    m.channelList.content = CreateObject("roSGNode", "ContentNode")
end sub

' Loads the page at `offset` of the current group: for the list ("list") or to play `playIndex`
' once it arrives ("zap"), `target` being that channel's index.
sub fetchPage(offset as integer, purpose as string, target as integer)
    if m.sources.Count() = 0 or m.groupIndex < 0 or m.groupIndex >= m.groups.Count() then return
    source = m.sources[m.sourceIndex]
    group = m.groups[m.groupIndex]
    if purpose = "list" then m.listRequested = true
    args = tsChannelsArgs(source.id, group.id, offset, m.PAGE)
    rpc("catalog.channels", args, "channels", { gen: m.listGen, offset: offset, purpose: purpose, playIndex: target, token: m.playToken })
end sub

sub onChannels(ctx as object, res as object)
    if ctx.gen <> m.listGen then return
    if ctx.purpose = "list" then m.listRequested = false
    if not res.ok then
        if ctx.purpose = "zap" then
            failPlay(ctx.token, "Couldn't start this channel (" + tsErrorText(res.error) + ")")
        else
            m.channelsMessage.text = tsErrorText(res.error)
        end if
        return
    end if
    page = res.data
    items = []
    if type(page) = "roAssociativeArray" then
        m.total = tsNum(page.total)
        if type(page.items) = "roArray" then items = page.items
    end if
    for i = 0 to items.Count() - 1
        m.channels[(ctx.offset + i).ToStr()] = items[i]
    end for

    ' The list grows only by whole pages in order; a zap's page further on is kept for later.
    if ctx.offset = m.listLoaded and items.Count() > 0 then
        source = m.sources[m.sourceIndex]
        root = m.channelList.content
        refs = []
        for each ch in items
            row = root.CreateChild("ContentNode")
            row.title = tsChannelLabel(ch)
            row.description = ""
            row.hdPosterUrl = tsImageUrl(m.base, ch.logoUrl, source.id)
            refs.Push(ch.ref)
        end for
        m.listLoaded = m.listLoaded + items.Count()
        rpc("epg.nowNext", { refs: refs, offsetMinutes: m.epgOffset }, "nownext", { gen: m.listGen, offset: ctx.offset, count: items.Count() })
    end if
    if m.listLoaded = 0 then
        m.channelsMessage.text = "No channels in this group"
    else
        m.channelsMessage.text = ""
    end if

    if ctx.purpose = "zap" and ctx.token = m.playToken then
        if m.channels.DoesExist(ctx.playIndex.ToStr()) then
            playIndex(ctx.playIndex)
        else
            failPlay(m.playToken, "Couldn't find this channel. The list may have changed on the server.")
        end if
    end if
end sub

sub onNowNext(ctx as object, res as object)
    if ctx.gen <> m.listGen or not res.ok then return
    root = m.channelList.content
    for i = ctx.offset to ctx.offset + ctx.count - 1
        ch = m.channels.Lookup(i.ToStr())
        if ch <> invalid then
            title = tsNowTitle(res.data, ch.ref)
            m.nowTitles[i.ToStr()] = title
            row = root.GetChild(i)
            if row <> invalid then row.description = title
        end if
    end for
end sub

sub onChannelFocused()
    focused = m.channelList.itemFocused
    if not m.listRequested and tsShouldLoadMore(focused, m.listLoaded, m.total, m.LOAD_AHEAD) then fetchPage(m.listLoaded, "list", -1)
end sub

sub onChannelSelected()
    playIndex(m.channelList.itemSelected)
end sub

sub setListContent(list as object, names as object)
    root = CreateObject("roSGNode", "ContentNode")
    for each name in names
        item = root.CreateChild("ContentNode")
        item.title = name
    end for
    list.content = root
end sub

sub focusColumn(column as string)
    if column = "sources" and not m.sourceList.visible then column = "groups"
    m.column = column
    if m.view <> "browser" then return
    if column = "sources" then
        m.sourceList.SetFocus(true)
    else if column = "groups" then
        m.groupList.SetFocus(true)
    else
        m.channelList.SetFocus(true)
    end if
end sub

' ---- playing --------------------------------------------------------------------------------

' Plays channel `index` of the current group: the parental check first (Ask mode), then the
' stream through the server's proxy. A channel whose page hasn't loaded is fetched first.
sub playIndex(index as integer)
    if index < 0 then return
    ch = m.channels.Lookup(index.ToStr())
    m.playToken = m.playToken + 1
    m.playingIndex = index
    showPlayer()
    if ch = invalid then
        showBanner(index, "Loading...", false)
        fetchPage(tsPageOffset(index, m.PAGE), "zap", index)
        return
    end if
    m.video.control = "stop"
    showBanner(index, "Loading...", false)
    ctx = { token: m.playToken, index: index, channel: ch, source: m.sources[m.sourceIndex] }
    rpc("parental.status", invalid, "parental", ctx)
end sub

sub onParentalStatus(ctx as object, res as object)
    if ctx.token <> m.playToken then return
    if not res.ok then
        ' The gate fails closed, as in the web app; an older server without parental controls is fine.
        if type(res.error) = "roAssociativeArray" and res.error.code = "unsupported" then
            resolveStream(ctx)
        else
            failPlay(ctx.token, "Couldn't check the parental lock (" + tsErrorText(res.error) + ")")
        end if
        return
    end if
    if not tsParentalGateApplies(res.data) then
        resolveStream(ctx)
        return
    end if
    item = { ref: ctx.channel.ref }
    if tsStr(ctx.channel.categoryId) <> "" then item.categoryId = ctx.channel.categoryId
    rpc("parental.check", { items: [item] }, "locked", ctx)
end sub

sub onLocked(ctx as object, res as object)
    if ctx.token <> m.playToken then return
    if not res.ok then
        failPlay(ctx.token, "Couldn't check the parental lock (" + tsErrorText(res.error) + ")")
    else if tsIsLocked(res.data, ctx.channel.ref) then
        failPlay(ctx.token, "This channel is locked. Unlock it in the app on your computer or phone.")
    else
        resolveStream(ctx)
    end if
end sub

sub resolveStream(ctx as object)
    kind = tsStr(ctx.source.kind)
    ch = ctx.channel
    if kind = "xtream" then
        ' HLS: Roku can't play the raw MPEG-TS that "auto" picks for the web player.
        rpc("xtream.streamUrl", { ref: ch.ref, autoFormat: "m3u8" }, "stream", ctx)
    else if kind = "stalker" then
        rpc("stalker.streamUrl", { ref: ch.ref }, "stream", ctx)
    else if tsStr(ch.url) <> "" then
        startStream(ctx, { url: ch.url, kind: "direct", headers: tsMergeHeaders(m3uHeaders(ctx.source), ch.headers) })
    else
        rpc("catalog.item", { ref: ch.ref }, "item", ctx)
    end if
end sub

function m3uHeaders(source as object) as dynamic
    if type(source.m3u) = "roAssociativeArray" then return source.m3u.headers
    return invalid
end function

sub onItem(ctx as object, res as object)
    if ctx.token <> m.playToken then return
    if not res.ok then
        failPlay(ctx.token, "Couldn't start this channel (" + tsErrorText(res.error) + ")")
        return
    end if
    item = res.data
    if type(item) <> "roAssociativeArray" or tsStr(item.url) = "" then
        failPlay(ctx.token, "This channel has no stream address.")
        return
    end if
    headers = item.headers
    if headers = invalid then headers = ctx.channel.headers
    startStream(ctx, { url: item.url, kind: "direct", headers: tsMergeHeaders(m3uHeaders(ctx.source), headers) })
end sub

sub onStream(ctx as object, res as object)
    if ctx.token <> m.playToken then return
    if not res.ok or type(res.data) <> "roAssociativeArray" or tsStr(res.data.url) = "" then
        failPlay(ctx.token, "Couldn't start this channel (" + tsErrorText(res.error) + ")")
        return
    end if
    startStream(ctx, res.data)
end sub

sub startStream(ctx as object, src as object)
    format = tsStreamFormat(src.kind, src.url)
    if format = "" then
        failPlay(ctx.token, "Roku can't play this channel's stream type (MPEG-TS). Channels your server gets as HLS (.m3u8) play.")
        return
    end if
    content = CreateObject("roSGNode", "ContentNode")
    content.url = tsProxyUrl(m.base, src, tsStr(ctx.channel.ref.sourceId))
    content.streamFormat = format
    content.title = tsChannelLabel(ctx.channel)
    content.live = true
    if m.auth <> "" then content.httpHeaders = ["Authorization:" + m.auth]
    m.video.content = content
    m.video.control = "play"
end sub

sub failPlay(token as integer, text as string)
    if token <> m.playToken then return
    m.video.control = "stop"
    showBanner(m.playingIndex, text, true)
end sub

sub onVideoState()
    if m.view <> "player" then return
    state = m.video.state
    if state = "buffering" then
        showBanner(m.playingIndex, "Loading...", false)
    else if state = "playing" then
        showBanner(m.playingIndex, nowLine(m.playingIndex), false)
        m.bannerTimer.control = "start"
    else if state = "error" then
        detail = m.video.errorMsg
        text = "Couldn't start this channel"
        if detail <> "" then text = text + " (" + detail + ")"
        showBanner(m.playingIndex, text, true)
    else if state = "finished" then
        showBanner(m.playingIndex, "The stream ended", true)
    end if
end sub

function nowLine(index as integer) as string
    title = m.nowTitles.Lookup(index.ToStr())
    if title = invalid or title = "" then return "Up/Down to change channel · Back for the list"
    return "Now: " + title
end function

sub showPlayer()
    m.view = "player"
    m.browserView.visible = false
    m.video.visible = true
    ' The scene keeps the keys, so Up/Down zap instead of opening the Video node's own controls.
    m.top.SetFocus(true)
end sub

sub showBanner(index as integer, line as string, sticky as boolean)
    title = ""
    ch = m.channels.Lookup(index.ToStr())
    if ch <> invalid then title = tsChannelLabel(ch)
    m.bannerTitle.text = title
    m.bannerLine.text = line
    m.banner.visible = true
    m.bannerTimer.control = "stop"
    m.bannerSticky = sticky
end sub

sub onBannerTimer()
    if not m.bannerSticky then m.banner.visible = false
end sub

sub stopPlayback()
    m.playToken = m.playToken + 1
    m.video.control = "stop"
    m.video.visible = false
    m.banner.visible = false
end sub

sub closePlayer()
    stopPlayback()
    showBrowser()
    focusColumn("channels")
    if m.playingIndex >= 0 and m.playingIndex < m.listLoaded then m.channelList.jumpToItem = m.playingIndex
end sub

sub zap(stepBy as integer)
    if m.total <= 0 then return
    playIndex(tsZapIndex(m.playingIndex, stepBy, m.total))
end sub

' ---- remote ---------------------------------------------------------------------------------

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if m.view = "player" then return onPlayerKey(key)
    if m.view = "setup" then
        ' Back leaves setup unchanged for the saved server; with none saved it closes the channel.
        if key = "back" and m.hasServer then
            reg = CreateObject("roRegistrySection", "server")
            m.addressInput = reg.Read("origin")
            m.user = reg.Read("user")
            m.password = reg.Read("password")
            m.base = tsOriginString(tsOriginFromInput(m.addressInput))
            m.auth = tsBasicAuth(m.user, m.password)
            showBrowser()
            if m.sources.Count() = 0 then loadSources()
            return true
        end if
        return false
    end if

    if key = "options" then
        showSetup("")
        return true
    else if key = "right" then
        if m.column = "sources" then
            focusColumn("groups")
            return true
        else if m.column = "groups" and m.listLoaded > 0 then
            focusColumn("channels")
            return true
        end if
    else if key = "left" then
        if m.column = "channels" then
            focusColumn("groups")
            return true
        else if m.column = "groups" and m.sourceList.visible then
            focusColumn("sources")
            return true
        end if
    else if key = "back" then
        if m.column = "channels" then
            focusColumn("groups")
            return true
        else if m.column = "groups" and m.sourceList.visible then
            focusColumn("sources")
            return true
        end if
    end if
    return false
end function

function onPlayerKey(key as string) as boolean
    action = tsPlayerAction(key)
    if action = "next" then
        zap(1)
    else if action = "previous" then
        zap(-1)
    else if action = "close" then
        closePlayer()
    else if action = "info" then
        if m.banner.visible and not m.bannerSticky then
            m.banner.visible = false
        else
            showBanner(m.playingIndex, nowLine(m.playingIndex), m.bannerSticky)
            if not m.bannerSticky then m.bannerTimer.control = "start"
        end if
    else if action = "playpause" then
        if m.video.state = "paused" then
            m.video.control = "resume"
        else if m.video.state = "playing" then
            m.video.control = "pause"
        end if
    else
        return false
    end if
    return true
end function
