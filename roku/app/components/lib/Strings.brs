' Strings.brs (prefix str_): every user-facing sentence, so translation can come later.
'
'   str_t("common.retry")                     -> "Try again"
'   str_f("sync.updating", { name: "Home" })  -> "Updating Home..."   ({name} placeholders)
'   str_errorText("network")                  -> what to do about an error code
'
' Each area adds its keys to its own table function below (str_tableHome, str_tableLive...), so
' areas never edit the same lines. Keys are "area.thing". A missing key shows the key itself, which
' a test or a look at the screen catches.

function str_t(key as string) as string
    table = str_table()
    v = table.Lookup(key)
    if v = invalid then return key
    return v
end function

' str_t with "{name}" placeholders filled from an associative array (values may be numbers).
function str_f(key as string, values as object) as string
    return str_fill(str_t(key), values)
end function

function str_fill(text as string, values as object) as string
    out = text
    if type(values) <> "roAssociativeArray" then return out
    for each k in values
        v = values[k]
        t = type(v)
        if t = "roString" or t = "String" then
            s = v
        else if v = invalid then
            s = ""
        else if t = "roBoolean" or t = "Boolean" then
            if v then s = "true" else s = "false"
        else
            s = v.ToStr()
        end if
        out = out.Replace("{" + k + "}", s)
    end for
    return out
end function

' What an error code means and what to do, one or two short sentences. Codes (design.md, Catalog
' worker contract): network, auth, expired, notFound, format, unsupported, parse, storage, limit,
' gzip. An unknown code gets a generic sentence.
function str_errorText(code as string) as string
    key = "error." + code
    table = str_table()
    v = table.Lookup(key)
    if v = invalid then return table.Lookup("error.unknown")
    return v
end function

' The error sentence for a response's error ({code, message}), for a toast or an EmptyState.
function str_errorOf(err as dynamic) as string
    if type(err) <> "roAssociativeArray" then return str_errorText("unknown")
    code = err.code
    if type(code) <> "roString" and type(code) <> "String" then code = "unknown"
    return str_errorText(code)
end function

' The merged table, built once per component.
function str_table() as object
    if m.strTable <> invalid then return m.strTable
    table = {}
    for each part in [str_tableCommon(), str_tableErrors(), str_tableNav(), str_tableHome(), str_tableLive(), str_tablePlayer(), str_tableGuide(), str_tableVod(), str_tableSearch(), str_tableLibrary(), str_tableSources(), str_tableSettings(), str_tableParental(), str_tableProviders(), str_tableEpg()]
        table.Append(part)
    end for
    m.strTable = table
    return table
end function

' ---- foundation --------------------------------------------------------------------------------

function str_tableCommon() as object
    return {
        "app.name": "Tsrust IPTV",
        "common.ok": "OK",
        "common.cancel": "Cancel",
        "common.back": "Back",
        "common.retry": "Try again",
        "common.close": "Close",
        "common.save": "Save",
        "common.delete": "Delete",
        "common.edit": "Edit",
        "common.yes": "Yes",
        "common.no": "No",
        "common.loading": "Loading...",
        "common.comingSoon": "Coming soon",
        "common.comingSoonBody": "This screen is being built.",
        "common.empty": "Nothing here yet",
        "common.exitTitle": "Exit Tsrust IPTV?",
        "common.exit": "Exit",
        "common.stay": "Stay",
        "hint.ok": "OK",
        "hint.back": "Back",
        "hint.options": "*",
        "hint.left": "Left",
        "hint.right": "Right",
        "hint.updown": "Up/Down",
        "hint.play": "Play",
        "hint.revfwd": "Rew/FF",
        "hint.menu": "Menu",
        "hint.select": "Select",
        "hint.open": "Open",
        "hint.more": "More",
        "hint.page": "Page",
        "hint.close": "Close",
        "sync.updating": "Updating {name}...",
        "sync.updatingMany": "Updating {count} sources...",
        "sync.done": "{name} is up to date",
        "sync.failed": "Couldn't update {name}",
        "sync.stage.connect": "Connecting",
        "sync.stage.live": "Live channels",
        "sync.stage.movie": "Movies",
        "sync.stage.series": "Series",
        "sync.stage.index": "Building search",
        "sync.stage.done": "Done",
        "demo.name": "Demo",
        "demo.liveNews": "News",
        "demo.liveSports": "Sports",
        "demo.liveKids": "Kids",
        "demo.movies": "Open movies",
        "demo.moviesShort": "Shorts",
        "demo.series": "Demo series",
        "welcome.tryDemo": "Try the demo"
    }
end function

function str_tableErrors() as object
    return {
        "error.network": "Can't reach the server. Check that the TV is online and the address is right, then try again.",
        "error.auth": "The provider refused the user name or password. Check them in Sources.",
        "error.expired": "This account has expired. Renew it with your provider, then refresh the source.",
        "error.notFound": "That's no longer on the provider. Refresh the source to update the list.",
        "error.format": "The provider sent something this app can't read. Check the address in Sources.",
        "error.unsupported": "Roku can't do this with this source.",
        "error.parse": "The list couldn't be read. Refresh the source; if it keeps failing, check the address.",
        "error.storage": "The TV ran out of room for the list. Remove a source or clear data in Settings.",
        "error.limit": "Too many devices are using this account. Stop playback on another device, then try again.",
        "error.gzip": "This guide is gzip-compressed, which Roku can't unpack. Use an uncompressed XMLTV address.",
        "error.unknown": "Something went wrong. Try again."
    }
end function

function str_tableNav() as object
    return {
        "nav.home": "Home",
        "nav.live": "Live TV",
        "nav.guide": "Guide",
        "nav.movies": "Movies",
        "nav.series": "Series",
        "nav.search": "Search",
        "nav.library": "Library",
        "nav.sources": "Sources",
        "nav.settings": "Settings",
        "screen.player": "Player",
        "screen.movieDetail": "Movie",
        "screen.seriesDetail": "Series",
        "screen.sourceEditor": "Edit source",
        "screen.phoneAdd": "Add from phone",
        "screen.welcome": "Welcome"
    }
end function

' ---- areas: each owner adds keys to its own table only --------------------------------------

function str_tableHome() as object
    return {}
end function

function str_tableLive() as object
    return {}
end function

function str_tablePlayer() as object
    return {}
end function

function str_tableGuide() as object
    return {}
end function

function str_tableVod() as object
    return {}
end function

function str_tableSearch() as object
    return {}
end function

function str_tableLibrary() as object
    return {}
end function

function str_tableSources() as object
    return {}
end function

function str_tableSettings() as object
    return {}
end function

function str_tableParental() as object
    return {}
end function

function str_tableProviders() as object
    return {}
end function

function str_tableEpg() as object
    return {}
end function
