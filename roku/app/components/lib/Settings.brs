' Settings.brs (prefix set_, owner: settings): what SettingsScreen shows, as plain data, so the
' interpreter tests it. Sections, the rows of each section, choices, values and the text of this
' area. Needs Util.brs, Theme.brs, Strings.brs, Model.brs, Store.brs, Nav.brs and Parental.brs.
'
' A row is { id, kind, title, desc, value, on, danger, icon, swatch, meter, key }:
'   kind  toggle (OK flips `on`) | choice (OK opens a list) | action | lock (OK removes the lock
'         `key`) | info (nothing to do) | meter (an info row with a bar, `meter` 0..1)
'   swatch  a colour drawn before the value (the accent row)
'
' Settings this area reads (defaults in st_defaultSettings):
'   upNext, preview (Live TV: OK previews first), rememberLastChannel, startScreen
'   (home | live | guide | lastChannel), timeFormat (12h | 24h), accent, qualityFilter
'   (all | hd | fhd | uhd), and the parental ones (Parental.brs).

' ---- settings ----------------------------------------------------------------------------------

function set_get(key as string) as dynamic
    return st_getSetting(key)
end function

' ---- sections ----------------------------------------------------------------------------------

function set_sections() as object
    return [
        { id: "playback", label: set_t("set.playback"), lead: set_t("set.playbackLead"), icon: "play" },
        { id: "display", label: set_t("set.display"), lead: set_t("set.displayLead"), icon: "star" },
        { id: "parental", label: set_t("set.parental"), lead: set_t("set.parentalLead"), icon: "lock" },
        { id: "data", label: set_t("set.data"), lead: set_t("set.dataLead"), icon: "refresh" },
        { id: "about", label: set_t("set.about"), lead: set_t("set.aboutLead"), icon: "info" }
    ]
end function

function set_sectionIndex(id as string) as integer
    list = set_sections()
    for i = 0 to list.Count() - 1
        if list[i].id = id then return i
    end for
    return 0
end function

' ---- choices -----------------------------------------------------------------------------------

' The choices of a choice setting: [{ id, label, color? }].
function set_choices(key as string) as object
    if key = "startScreen" then
        return [
            { id: "home", label: str_t("nav.home") },
            { id: "live", label: str_t("nav.live") },
            { id: "guide", label: str_t("nav.guide") },
            { id: "lastChannel", label: set_t("set.lastChannel") }
        ]
    end if
    if key = "timeFormat" then
        return [
            { id: "12h", label: set_t("set.clock12") },
            { id: "24h", label: set_t("set.clock24") }
        ]
    end if
    if key = "groupLanguage" then
        return [
            { id: "english", label: set_t("set.langEnglish") },
            { id: "all", label: set_t("set.langAll") }
        ]
    end if
    if key = "qualityFilter" then
        return [
            { id: "all", label: set_t("set.qualityAll") },
            { id: "hd", label: set_t("set.qualityHd") },
            { id: "fhd", label: set_t("set.qualityFhd") },
            { id: "uhd", label: set_t("set.qualityUhd") }
        ]
    end if
    if key = "parentalMode" then
        return [
            { id: "hide", label: set_t("set.modeHide") },
            { id: "ask", label: set_t("set.modeAsk") }
        ]
    end if
    if key = "accent" then
        out = []
        for each a in th_accents()
            out.Push({ id: a.id, label: a.name, color: a.color })
        end for
        return out
    end if
    return []
end function

' The label of a choice setting's value; the first choice's label for an unknown value, except a
' start screen named by another rail item ("movies" shows "Movies").
function set_choiceLabel(key as string, value as dynamic) as string
    id = u_str(value)
    list = set_choices(key)
    for each c in list
        if c.id = id then return c.label
    end for
    if key = "startScreen" then
        item = nav_railItem(id)
        if item <> invalid then return item.label
    end if
    if list.Count() = 0 then return ""
    return list[0].label
end function

function set_choiceTitle(key as string) as string
    return set_t("set.choose." + key)
end function

' ---- rows --------------------------------------------------------------------------------------

' The rows of one section. ctx: { syncText ("" when no refresh runs), busy ("" or "clearCache" /
' "reset"), version ("1.0.0"), usage (st_usage(), Data only) }.
function set_rows(sectionId as string, ctx as object) as object
    if sectionId = "playback" then return set_playbackRows()
    if sectionId = "display" then return set_displayRows()
    if sectionId = "parental" then return set_parentalRows()
    if sectionId = "data" then return set_dataRows(ctx)
    if sectionId = "about" then return set_aboutRows(ctx)
    return []
end function

function set_row(id as string, kind as string, title as string, desc as string) as object
    return { id: id, kind: kind, title: title, desc: desc, value: "", on: false, danger: false, icon: "", swatch: "", meter: 0.0, key: "" }
end function

function set_toggle(id as string, title as string, desc as string) as object
    r = set_row(id, "toggle", title, desc)
    r.on = u_bool(set_get(id))
    if r.on then
        r.value = set_t("set.on")
    else
        r.value = set_t("set.off")
    end if
    return r
end function

function set_choice(id as string, title as string, desc as string) as object
    r = set_row(id, "choice", title, desc)
    r.value = set_choiceLabel(id, set_get(id))
    return r
end function

function set_playbackRows() as object
    return [
        set_toggle("upNext", set_t("set.upNext"), set_t("set.upNextDesc")),
        set_toggle("preview", set_t("set.preview"), set_t("set.previewDesc")),
        set_toggle("rememberLastChannel", set_t("set.rememberLast"), set_t("set.rememberLastDesc")),
        set_choice("startScreen", set_t("set.startScreen"), set_t("set.startScreenDesc"))
    ]
end function

function set_displayRows() as object
    accent = set_choice("accent", set_t("set.accent"), set_t("set.accentDesc"))
    accent.swatch = th_accent(u_str(set_get("accent"))).color
    return [
        set_choice("timeFormat", set_t("set.clock"), set_t("set.clockDesc")),
        accent,
        set_choice("qualityFilter", set_t("set.quality"), set_t("set.qualityDesc")),
        set_choice("groupLanguage", set_t("set.groupLanguage"), set_t("set.groupLanguageDesc"))
    ]
end function

function set_parentalRows() as object
    rows = []
    on = par_isEnabled()
    status = set_row("status", "info", "", "")
    status.icon = "lock"
    if not on then
        status.title = set_t("set.statusOff")
        status.desc = set_t("set.statusOffText")
    else if par_isUnlocked() then
        status.title = set_t("set.statusUnlocked")
        status.desc = set_t("set.statusUnlockedText")
    else
        status.title = set_t("set.statusLocked")
        if par_mode() = "ask" then
            status.desc = set_t("set.statusLockedAsk")
        else
            status.desc = set_t("set.statusLockedHide")
        end if
    end if
    retry = par_retryAfter()
    if retry > 0 then status.desc = set_f("set.lockoutActive", { time: u_positionText(retry) })
    rows.Push(status)

    if on then
        if par_isUnlocked() then
            rows.Push(set_row("lockNow", "action", set_t("set.lockNow"), set_t("set.lockNowDesc")))
        else
            rows.Push(set_row("unlock", "action", set_t("set.unlock"), set_t("set.unlockDesc")))
        end if
        rows.Push(set_row("changePin", "action", set_t("set.changePin"), set_t("set.changePinDesc")))
    else
        rows.Push(set_row("setPin", "action", set_t("set.setPin"), set_t("set.setPinDesc")))
    end if
    mode = set_choice("parentalMode", set_t("set.mode"), "")
    if par_mode() = "ask" then
        mode.desc = set_t("set.modeAskDesc")
    else
        mode.desc = set_t("set.modeHideDesc")
    end if
    rows.Push(mode)
    rows.Push(set_toggle("autoLockAdult", set_t("set.autoAdult"), set_t("set.autoAdultDesc")))
    if on then
        off = set_row("turnOff", "action", set_t("set.turnOff"), set_t("set.turnOffDesc"))
        off.danger = true
        rows.Push(off)
    end if

    locks = set_lockRows()
    header = set_row("locksHeader", "info", set_f("set.locksTitle", { count: locks.Count() }), "")
    if locks.Count() = 0 then
        header.desc = set_t("set.locksNone")
    else if on then
        header.desc = set_t("set.locksText")
    else
        header.desc = set_t("set.locksKept")
    end if
    rows.Push(header)
    rows.Append(locks)
    return rows
end function

' One row per lock, newest first.
function set_lockRows() as object
    rows = []
    for each e in st_newestFirst(st_list("locks"))
        key = u_str(e.r)
        d = par_describeKey(key)
        if d <> invalid then
            name = u_str(e.n)
            if name = "" then name = d.name
            if name = "" and d.type = "item" then name = d.id
            r = set_row("lock:" + key, "lock", name, set_f("set.lockWhere", { kind: set_lockKindText(d), source: set_sourceName(d.sourceId) }))
            r.key = key
            r.icon = "lock"
            r.value = set_t("set.removeLock")
            rows.Push(r)
        end if
    end for
    return rows
end function

' "TV group", "Movie group", "Series group", "Channel", "Movie", "Series", "Episode".
function set_lockKindText(d as object) as string
    if d.type = "group" then return set_t("set.kindGroup." + d.kind)
    return set_t("set.kind." + d.kind)
end function

function set_sourceName(sourceId as string) as string
    s = st_source(sourceId)
    if s = invalid then return set_t("set.removedSource")
    name = u_str(s.name)
    if name = "" then return set_t("set.unnamedSource")
    return name
end function

function set_dataRows(ctx as object) as object
    rows = []
    n = st_sources().Count()
    refresh = set_row("refresh", "action", set_t("set.refreshAll"), "")
    refresh.icon = "refresh"
    if n = 0 then
        refresh.desc = set_t("set.refreshNone")
    else if n = 1 then
        refresh.desc = set_t("set.refreshOne")
    else
        refresh.desc = set_f("set.refreshMany", { count: n })
    end if
    refresh.value = u_str(ctx.syncText)
    rows.Push(refresh)
    rows.Push(set_toggle("xtreamXmltv", set_t("set.xtreamGuide"), set_t("set.xtreamGuideDesc")))

    clear = set_row("clearCache", "action", set_t("set.clearCache"), set_t("set.clearCacheDesc"))
    clear.icon = "trash"
    if u_str(ctx.busy) = "clearCache" then clear.value = set_t("set.clearing")
    rows.Push(clear)

    usage = u_aa(ctx.usage)
    total = u_num(usage.total)
    meter = set_row("storage", "meter", set_t("set.storage"), set_usageText(usage))
    meter.value = set_f("set.storageOf", { used: set_bytesText(total), limit: set_bytesText(16384) })
    meter.meter = u_fraction(total, 16384)
    rows.Push(meter)

    reset = set_row("reset", "action", set_t("set.reset"), set_t("set.resetDesc"))
    reset.icon = "alert"
    reset.danger = true
    rows.Push(reset)
    return rows
end function

function set_aboutRows(ctx as object) as object
    app = set_row("app", "info", str_t("app.name"), set_t("set.aboutApp"))
    v = u_str(ctx.version)
    if v <> "" then app.value = set_f("set.version", { version: v })
    privacy = set_row("privacy", "info", set_t("set.privacy"), set_t("set.privacyText"))
    privacy.icon = "info"
    remote = set_row("remote", "info", set_t("set.remote"), set_t("set.remoteText"))
    return [app, privacy, remote]
end function

' ---- text helpers ------------------------------------------------------------------------------

' "512 bytes", "1.2 KB", "16 KB".
function set_bytesText(n as integer) as string
    if n < 1024 then
        if n = 1 then return set_t("set.byte")
        return set_f("set.bytes", { count: n })
    end if
    tenths = (n * 10 + 512) \ 1024
    whole = tenths \ 10
    rest = tenths mod 10
    if rest = 0 then return set_f("set.kb", { count: whole.ToStr() })
    return set_f("set.kb", { count: whole.ToStr() + "." + rest.ToStr() })
end function

' The biggest parts of the saved data: "Sources 1.2 KB, Favorites 300 bytes, History 96 bytes".
function set_usageText(usage as object) as string
    parts = []
    for each section in st_sections()
        bytes = u_num(usage.Lookup(section))
        if bytes > 0 then parts.Push({ section: section, bytes: bytes })
    end for
    if parts.Count() = 0 then return set_t("set.storageEmpty")
    parts.SortBy("bytes", "r")
    out = []
    for i = 0 to u_clamp(parts.Count(), 0, 4) - 1
        out.Push(set_t("set.section." + parts[i].section) + " " + set_bytesText(parts[i].bytes))
    end for
    return u_join(out, ", ")
end function

' "Updating Demo: Live channels 120 of 400" while a sync runs, else "".
function set_syncText(progress as dynamic, sources as object) as string
    if type(progress) <> "roAssociativeArray" then return ""
    if not u_bool(progress.active) then return ""
    name = ""
    for each s in sources
        if s.id = u_str(progress.sourceId) then name = u_str(s.name)
    end for
    stage = u_str(progress.stage)
    label = str_t("sync.stage." + stage)
    if label = "sync.stage." + stage then label = ""
    total = u_num(progress.total)
    if total > 0 and label <> "" then label = label + " " + set_f("set.ofTotal", { done: u_num(progress.done), total: total })
    if label = "" then return set_f("set.updatingName", { name: name })
    return set_f("set.updatingStage", { name: name, stage: label })
end function

' The footer for the focused row (pane "options") or the section list (pane "sections").
function set_hints(pane as string, row as dynamic, rowCount as integer) as object
    if pane <> "options" then
        return [nav_hint(str_t("hint.ok"), str_t("hint.open")), nav_hint(str_t("hint.left"), str_t("hint.menu")), nav_hint(str_t("hint.back"), str_t("nav.home"))]
    end if
    out = []
    if type(row) = "roAssociativeArray" then
        kind = u_str(row.kind)
        if kind = "toggle" then
            if u_bool(row.on) then
                out.Push(nav_hint(str_t("hint.ok"), set_t("set.hintTurnOff")))
            else
                out.Push(nav_hint(str_t("hint.ok"), set_t("set.hintTurnOn")))
            end if
        else if kind = "choice" then
            out.Push(nav_hint(str_t("hint.ok"), set_t("set.hintChange")))
        else if kind = "action" then
            out.Push(nav_hint(str_t("hint.ok"), str_t("hint.select")))
        else if kind = "lock" then
            out.Push(nav_hint(str_t("hint.ok"), set_t("set.removeLock")))
        end if
    end if
    out.Push(nav_hint(str_t("hint.left"), set_t("set.hintSections")))
    if rowCount > 6 then out.Push(nav_hint(str_t("hint.revfwd"), str_t("hint.page")))
    out.Push(nav_hint(str_t("hint.back"), set_t("set.hintSections")))
    return out
end function

' ---- strings -----------------------------------------------------------------------------------

function set_t(key as string) as string
    if m.setTable = invalid then m.setTable = set_table()
    v = m.setTable.Lookup(key)
    if not u_isString(v) then return key
    return v
end function

function set_f(key as string, values as object) as string
    return str_fill(set_t(key), values)
end function

' User-facing text of the settings area (English; wording from src/i18n/en/settings.json,
' parental.json and live.json where the desktop has it).
function set_table() as object
    return {
        "set.playback": "Playback",
        "set.playbackLead": "What OK and the player do, and where the app opens.",
        "set.display": "Display",
        "set.displayLead": "Clock, accent color and which channels show.",
        "set.parental": "Parental controls",
        "set.parentalLead": "Keep groups, channels, movies and series behind a PIN.",
        "set.data": "Data",
        "set.dataLead": "Refresh sources, free space or start over.",
        "set.about": "About",
        "set.aboutLead": "Version and privacy.",
        "set.on": "On",
        "set.off": "Off",
        "set.upNext": "Up next",
        "set.upNextDesc": "Near the end of an episode, shows the next one and starts it after a short countdown.",
        "set.xtreamGuide": "Use the account guide (Xtream)",
        "set.xtreamGuideDesc": "Xtream accounts without a guide address download the panel's full guide (xmltv.php). It can be large and slow; off, the guide asks the panel per channel.",
        "set.preview": "Preview channels in Live TV",
        "set.previewDesc": "OK plays a channel in the preview first, and OK again goes full screen. Off: OK goes straight to full screen.",
        "set.rememberLast": "Remember the last channel",
        "set.rememberLastDesc": "Live TV opens on the channel you watched last.",
        "set.startScreen": "Start screen",
        "set.startScreenDesc": "Where the app opens. Last channel starts playing the channel you watched last.",
        "set.lastChannel": "Last channel",
        "set.clock": "Clock",
        "set.clockDesc": "How times show in the guide and the player.",
        "set.clock12": "12-hour (9:30 PM)",
        "set.clock24": "24-hour (21:30)",
        "set.accent": "Accent color",
        "set.accentDesc": "Used for focus, the selected item and progress. Move through the colors to try each one.",
        "set.groupLanguage": "Categories",
        "set.groupLanguageDesc": "English only shows the UK, US and other English categories and the big English streaming services, in Live TV, the guide, Movies, Series and Search. Other countries and scripts are hidden.",
        "set.langEnglish": "English only",
        "set.langAll": "All languages",
        "set.choose.groupLanguage": "Categories",
        "set.quality": "Channel quality",
        "set.qualityDesc": "Hides Live TV channels whose name marks a lower quality. Quality is read from each channel's name (SD, HD, FHD, 4K).",
        "set.qualityAll": "Any quality",
        "set.qualityHd": "HD (720p) and up",
        "set.qualityFhd": "Full HD (1080p) and up",
        "set.qualityUhd": "4K only",
        "set.choose.startScreen": "Start screen",
        "set.choose.timeFormat": "Clock",
        "set.choose.qualityFilter": "Channel quality",
        "set.choose.parentalMode": "When something is locked",
        "set.choose.accent": "Accent color",
        "set.choose.accentText": "Move up and down to try a color. OK keeps it, Back puts the old one back.",
        "set.statusOff": "Parental controls are off",
        "set.statusOffText": "Set a PIN to hide or lock groups, channels, movies and series. Only someone with the PIN can open them.",
        "set.statusLocked": "Locked",
        "set.statusLockedHide": "Locked content is hidden from every list and search until someone enters the PIN.",
        "set.statusLockedAsk": "Locked content stays visible and asks for the PIN before it opens.",
        "set.statusUnlocked": "Unlocked",
        "set.statusUnlockedText": "Locked content is open until the app closes, or until you lock it again.",
        "set.lockoutActive": "Too many wrong PINs. The PIN can be tried again in {time}.",
        "set.setPin": "Set PIN",
        "set.setPinDesc": "Choose 4 digits. A forgotten PIN can't be reset, so keep it somewhere safe.",
        "set.changePin": "Change PIN",
        "set.changePinDesc": "You need the current PIN.",
        "set.lockNow": "Lock now",
        "set.lockNowDesc": "Hides or locks content again right away.",
        "set.unlock": "Unlock",
        "set.unlockDesc": "Opens locked content until the app closes, or until you lock it again.",
        "set.unlocked": "Unlocked until the app closes",
        "set.mode": "When something is locked",
        "set.modeHide": "Hide it",
        "set.modeAsk": "Ask for the PIN",
        "set.modeHideDesc": "Locked groups and titles disappear from lists and search.",
        "set.modeAskDesc": "Locked groups and titles stay in lists. Opening or playing one asks for the PIN.",
        "set.autoAdult": "Lock adult groups automatically",
        "set.autoAdultDesc": "Groups named XXX, Adult, 18+ and similar are locked without picking them one by one.",
        "set.turnOff": "Turn off parental controls",
        "set.turnOffDesc": "Removes the PIN. Your locks are kept for when you set a PIN again.",
        "set.turnOffTitle": "Turn off parental controls?",
        "set.turnOffText": "Locked content opens for everyone until a new PIN is set.",
        "set.turnOffButton": "Turn off",
        "set.locksTitle": "Locked content ({count})",
        "set.locksNone": "Nothing is locked yet. Lock a group, channel, movie or series from its * menu.",
        "set.locksText": "Lock more from any group, channel, movie or series with *. Select a lock here to remove it.",
        "set.locksKept": "These locks are kept and apply again once you set a PIN.",
        "set.lockWhere": "{kind} in {source}",
        "set.kindGroup.live": "TV group",
        "set.kindGroup.movie": "Movie group",
        "set.kindGroup.series": "Series group",
        "set.kind.live": "Channel",
        "set.kind.movie": "Movie",
        "set.kind.series": "Series",
        "set.kind.episode": "Episode",
        "set.removedSource": "a removed source",
        "set.unnamedSource": "an unnamed source",
        "set.removeLock": "Remove lock",
        "set.lockRemoved": "Lock removed from {name}",
        "set.pinChooseTitle": "Set a parental PIN",
        "set.pinChangeTitle": "Change the PIN",
        "set.pinChoose": "Choose 4 digits. Anyone who knows the PIN can open locked content and change these settings.",
        "set.pinNoRecovery": "A forgotten PIN can't be reset. Keep it somewhere safe.",
        "set.pinAgainTitle": "Enter the new PIN again",
        "set.pinAgain": "Enter the same 4 digits to confirm them.",
        "set.pinWeak": "Easy to guess: repeated or consecutive digits are the first ones a child tries.",
        "set.pinMismatch": "The PINs did not match. Choose the new PIN again.",
        "set.pinCurrentTitle": "Enter the current PIN",
        "set.pinCurrent": "Enter the PIN you use now.",
        "set.pinAuthTitle": "Enter the PIN to save",
        "set.pinAuth": "Changing parental settings needs the PIN.",
        "set.pinRemoveLockTitle": "Enter the PIN to remove the lock",
        "set.pinRemoveLock": "{name} will open without the PIN.",
        "set.pinResetTitle": "Enter the PIN to reset",
        "set.pinReset": "Resetting removes the PIN and every lock.",
        "set.pinTurnOffTitle": "Enter the PIN to turn off",
        "set.pinSet": "Parental controls are on. Lock things from their * menu.",
        "set.pinChanged": "PIN changed",
        "set.turnedOff": "Parental controls are off. Your locks are kept.",
        "set.lockedNow": "Parental controls locked",
        "set.saved": "Saved",
        "set.refreshAll": "Refresh all sources",
        "set.refreshNone": "Add a source first in Sources.",
        "set.refreshOne": "Downloads your source's channels, movies and series again.",
        "set.refreshMany": "Downloads the channels, movies and series of all {count} sources again.",
        "set.refreshStarted": "Refreshing all sources...",
        "set.refreshDone": "All sources are up to date",
        "set.refreshFailed": "{count} of {total} sources couldn't refresh. {error}",
        "set.refreshRunning": "A refresh is already running",
        "set.updatingName": "Updating {name}...",
        "set.updatingStage": "{name}: {stage}",
        "set.ofTotal": "{done} of {total}",
        "set.clearCache": "Clear cached lists",
        "set.clearCacheDesc": "Removes downloaded channel lists, guide data and details. They download again from your sources right away.",
        "set.clearCacheTitle": "Clear cached lists?",
        "set.clearCacheText": "Lists and the guide are empty until they download again. Favorites, history and settings stay.",
        "set.clearCacheButton": "Clear",
        "set.clearing": "Clearing...",
        "set.cleared": "Cache cleared. Downloading your lists again.",
        "set.clearedNoSources": "Cache cleared",
        "set.storage": "Saved data",
        "set.storageOf": "{used} of {limit}",
        "set.storageEmpty": "Nothing saved yet. Sources, settings, favorites and history are kept here.",
        "set.byte": "1 byte",
        "set.bytes": "{count} bytes",
        "set.kb": "{count} KB",
        "set.section.sources": "Sources",
        "set.section.settings": "Settings",
        "set.section.favorites": "Favorites",
        "set.section.history": "History",
        "set.section.positions": "Resume points",
        "set.section.mylist": "My List",
        "set.section.watched": "Watched",
        "set.section.locks": "Locks",
        "set.section.hidden": "Hidden",
        "set.reset": "Reset the app",
        "set.resetDesc": "Removes every source, setting, favorite, lock and resume point, and the PIN. The app starts over.",
        "set.resetTitle": "Reset the app?",
        "set.resetText": "Everything saved on this TV is removed. This can't be undone.",
        "set.resetButton": "Reset",
        "set.resetting": "Resetting...",
        "set.aboutApp": "Live TV, a guide, movies and series from your own IPTV sources.",
        "set.version": "Version {version}",
        "set.privacy": "Privacy",
        "set.privacyText": "No telemetry and no accounts. The app connects only to the providers you add, plus public test streams when you try the demo. Your sources and PIN stay on this TV.",
        "set.remote": "Remote",
        "set.remoteText": "Left opens the menu, * opens options for what is focused, Rew and FF jump a page, Back goes back.",
        "set.hintTurnOn": "Turn on",
        "set.hintTurnOff": "Turn off",
        "set.hintChange": "Change",
        "set.hintSections": "Sections"
    }
end function
